import { TerragentError, TerragentInputError, setErrorName } from "./errors";
import type { ActionStatus } from "./types";

/**
 * Webhooks: verify that a request to your endpoint was sent by Terragent.
 *
 * Terragent signs every delivery with the endpoint's signing secret (shown
 * once when you add the endpoint in the developer dashboard):
 *
 *   Terragent-Signature: t=<unix seconds>,v1=<hex>
 *
 * where `v1` is the HMAC-SHA256 of `${t}.${rawBody}`, keyed with the whole
 * secret string (`whsec_…`, prefix included). `verifyWebhookSignature` checks
 * that, and that `t` is recent, with WebCrypto only, so it runs the same in
 * Node 20 and later, Cloudflare Workers, Deno and Bun.
 *
 * Always verify the raw request body, exactly as received. Parsing the JSON
 * and serialising it again changes the bytes, and the signature no longer
 * matches.
 */

/** The request header that carries the signature. */
export const WEBHOOK_SIGNATURE_HEADER = "Terragent-Signature";

/** The event types Terragent sends today. More may be added: ignore the ones you do not handle. */
export const WEBHOOK_EVENT_TYPES = ["action.status_changed", "webhook.test"] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/**
 * `action.status_changed`: an action of one of your project's agents moved to
 * `status`. Thin on purpose: read the action with `client.actions.get(actionId)`.
 * `previousStatus` is null for the first status of a new action.
 */
export interface ActionStatusChangedEvent {
  /** Unique per event, the same on every delivery attempt: use it to ignore a repeat. */
  id: string;
  type: "action.status_changed";
  apiVersion: "v1";
  createdAt: string;
  projectId: string;
  data: {
    actionId: string;
    agentId: string;
    status: ActionStatus;
    previousStatus: ActionStatus | null;
    statusReason: string | null;
  };
}

/** `webhook.test`: sent once when you press "Send test event". It reports nothing. */
export interface WebhookTestEvent {
  id: string;
  type: "webhook.test";
  apiVersion: "v1";
  createdAt: string;
  projectId: string;
  data: {
    endpointId: string;
  };
}

export type WebhookEvent = ActionStatusChangedEvent | WebhookTestEvent;

/** Why a delivery was not accepted. */
export type WebhookSignatureFailure =
  /** The `Terragent-Signature` header is absent or empty. */
  | "MISSING_HEADER"
  /** The header has no usable `t`, or more than one. */
  | "MALFORMED_HEADER"
  /** The header has a timestamp but no `v1` signature. */
  | "NO_V1_SIGNATURE"
  /** No `v1` signature matches this body and secret. */
  | "SIGNATURE_MISMATCH"
  /** The signature is right but older (or newer) than the tolerance allows. */
  | "TIMESTAMP_OUTSIDE_TOLERANCE"
  /** The signature is right but the body is not a Terragent event. */
  | "INVALID_PAYLOAD";

const MESSAGES: Record<WebhookSignatureFailure, string> = {
  MISSING_HEADER: "The request has no Terragent-Signature header.",
  MALFORMED_HEADER: "The Terragent-Signature header is not in the form t=<seconds>,v1=<hex>.",
  NO_V1_SIGNATURE: "The Terragent-Signature header carries no v1 signature.",
  SIGNATURE_MISMATCH:
    "The signature does not match this body and secret. Verify the raw request body, exactly as received, with the endpoint's own signing secret.",
  TIMESTAMP_OUTSIDE_TOLERANCE:
    "The signature is valid but its timestamp is outside the tolerance: the delivery is too old, or this machine's clock is wrong.",
  INVALID_PAYLOAD: "The signature is valid but the body is not a Terragent event.",
};

/**
 * A webhook delivery that must not be trusted. Answer it with a 400 and do
 * nothing else. `reason` says why; the message never contains the secret, the
 * signature or the body.
 */
export class TerragentWebhookSignatureError extends TerragentError {
  static {
    setErrorName(this, "TerragentWebhookSignatureError");
  }

  readonly reason: WebhookSignatureFailure;

  constructor(reason: WebhookSignatureFailure) {
    super(MESSAGES[reason]);
    this.reason = reason;
  }

  override toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), reason: this.reason };
  }
}

export interface VerifyWebhookSignatureInput {
  /**
   * The raw request body, exactly as received: the string from
   * `await request.text()`, or the bytes. Never a parsed object.
   */
  payload: string | Uint8Array | ArrayBuffer;
  /** The value of the `Terragent-Signature` header. */
  header: string | null | undefined;
  /** The endpoint's signing secret, `whsec_…`, as shown when the endpoint was added. */
  secret: string;
  /**
   * How far the signature's timestamp may be from this machine's clock, in
   * seconds. Default 300. It bounds how long a captured delivery can be replayed.
   */
  toleranceSeconds?: number;
}

const DEFAULT_TOLERANCE_SECONDS = 300;

/** A canonical decimal timestamp: digits, no sign, no leading zeros. */
const TIMESTAMP_PATTERN = /^(?:0|[1-9][0-9]*)$/;

interface ParsedHeader {
  timestampText: string;
  timestamp: number;
  v1: string[];
}

function parseHeader(header: string): ParsedHeader | null {
  let timestampText: string | null = null;
  const v1: string[] = [];
  for (const rawEntry of header.split(",")) {
    const entry = rawEntry.trim();
    const separator = entry.indexOf("=");
    // Not a `name=value` entry: unknown, so ignored like any other unknown entry.
    if (separator <= 0) continue;
    const name = entry.slice(0, separator).trim();
    const value = entry.slice(separator + 1).trim();
    if (name === "t") {
      // Two timestamps make it ambiguous which one was signed.
      if (timestampText !== null) return null;
      timestampText = value;
    } else if (name === "v1") {
      v1.push(value);
    }
    // Any other scheme is ignored, so a future one can be added next to v1.
  }
  if (timestampText === null || !TIMESTAMP_PATTERN.test(timestampText)) return null;
  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp)) return null;
  return { timestampText, timestamp, v1 };
}

function toHex(bytes: ArrayBuffer): string {
  let hex = "";
  for (const byte of new Uint8Array(bytes)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Every character is compared whatever the earlier ones were. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

function payloadBytes(payload: unknown): Uint8Array {
  if (typeof payload === "string") return new TextEncoder().encode(payload);
  if (payload instanceof Uint8Array) return payload;
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  throw new TerragentInputError(
    "payload must be the raw request body, as a string or as bytes. A parsed object cannot be verified: read the body with request.text() before parsing it.",
  );
}

function isEvent(value: unknown): value is WebhookEvent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return (
    typeof event.id === "string" &&
    typeof event.type === "string" &&
    typeof event.apiVersion === "string" &&
    typeof event.createdAt === "string" &&
    typeof event.projectId === "string" &&
    typeof event.data === "object" &&
    event.data !== null
  );
}

/**
 * Verify a webhook delivery and return its event.
 *
 * Resolves with the parsed, typed event when the `Terragent-Signature` header
 * matches the raw body and the secret, and its timestamp is within the
 * tolerance. Otherwise it rejects with a {@link TerragentWebhookSignatureError}
 * whose `reason` says why: answer such a request with a 400 and do not act on
 * it. The signature is checked before the timestamp, and every `v1` in the
 * header is compared in constant time.
 *
 * A wrong argument (no secret, a parsed object instead of the raw body, a
 * tolerance that is not a positive number) is a `TerragentInputError`.
 *
 * ```ts
 * const event = await verifyWebhookSignature({
 *   payload: await request.text(),
 *   header: request.headers.get("terragent-signature"),
 *   secret: process.env.TERRAGENT_WEBHOOK_SECRET!,
 * });
 * ```
 */
export async function verifyWebhookSignature(
  input: VerifyWebhookSignatureInput,
): Promise<WebhookEvent> {
  const options: Partial<VerifyWebhookSignatureInput> | null | undefined = input;
  if (typeof options !== "object" || options === null) {
    throw new TerragentInputError(
      "verifyWebhookSignature takes one object: { payload, header, secret }.",
    );
  }
  if (typeof options.secret !== "string" || options.secret.length === 0) {
    throw new TerragentInputError(
      "secret must be the endpoint's signing secret (whsec_…). It is empty or missing.",
    );
  }
  const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (typeof tolerance !== "number" || !Number.isFinite(tolerance) || tolerance <= 0) {
    throw new TerragentInputError("toleranceSeconds must be a positive number of seconds.");
  }
  const body = payloadBytes(options.payload);

  const header = options.header;
  if (typeof header !== "string" || header.trim().length === 0) {
    throw new TerragentWebhookSignatureError("MISSING_HEADER");
  }
  const parsed = parseHeader(header);
  if (parsed === null) throw new TerragentWebhookSignatureError("MALFORMED_HEADER");
  if (parsed.v1.length === 0) throw new TerragentWebhookSignatureError("NO_V1_SIGNATURE");

  const encoder = new TextEncoder();
  const prefix = encoder.encode(`${parsed.timestampText}.`);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix, 0);
  signed.set(body, prefix.length);
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(options.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = toHex(await crypto.subtle.sign("HMAC", key, signed));
  let matched = false;
  for (const candidate of parsed.v1) {
    // No early exit: every candidate is compared.
    if (constantTimeEqual(candidate, expected)) matched = true;
  }
  if (!matched) throw new TerragentWebhookSignatureError("SIGNATURE_MISMATCH");

  if (Math.abs(Date.now() / 1000 - parsed.timestamp) > tolerance) {
    throw new TerragentWebhookSignatureError("TIMESTAMP_OUTSIDE_TOLERANCE");
  }

  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new TerragentWebhookSignatureError("INVALID_PAYLOAD");
  }
  if (!isEvent(event)) throw new TerragentWebhookSignatureError("INVALID_PAYLOAD");
  return event;
}
