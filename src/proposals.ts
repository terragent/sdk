import { TerragentError, TerragentInputError } from "./errors";
import {
  ACTION_TYPES,
  type ActionProposal,
  type ActionType,
  type BaseUnits,
  type CreateActionRequestBody,
} from "./types";
import { toBaseUnitString } from "./units";

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const PROPOSAL_KEYS = ["agentId", "walletId", "mandateId", "actionType", "chainId", "intent"];
const INTENT_KEYS = ["description", "assetId", "amountBaseUnits", "destination"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  what: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length === 0) return;
  const hint = unknown.includes("idempotencyKey")
    ? " Pass the idempotency key as the second argument: propose(proposal, { idempotencyKey })."
    : "";
  throw new TerragentInputError(
    `Unknown ${what} field${unknown.length > 1 ? "s" : ""}: ${unknown.map((key) => JSON.stringify(key.slice(0, 40))).join(", ")}. ` +
      `Allowed fields: ${allowed.join(", ")}.${hint}`,
  );
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TerragentInputError(`${field} must be a non-empty string.`);
  }
  return value;
}

/**
 * Check that a value is shaped like a UUID before it is placed in a URL path.
 * @internal
 */
export function assertId(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new TerragentInputError(
      `${field} must be a UUID such as "123e4567-e89b-42d3-a456-426614174000".`,
    );
  }
  return value;
}

/**
 * Check an idempotency key: 8 to 128 characters from letters, digits, dot,
 * underscore, colon and hyphen.
 * @internal
 */
export function assertIdempotencyKey(value: unknown): string {
  if (typeof value !== "string" || !IDEMPOTENCY_KEY_RE.test(value)) {
    throw new TerragentInputError(
      "idempotencyKey must be 8 to 128 characters using only letters, digits, dot, underscore, colon or hyphen.",
    );
  }
  return value;
}

/**
 * A fresh, random idempotency key (a version 4 UUID).
 *
 * Generate it once per intended action and store it before you propose. Then a
 * crash or a lost response can be retried with the same key and the action is
 * still created only once.
 */
export function generateIdempotencyKey(): string {
  const webCrypto: Crypto | undefined = globalThis.crypto;
  if (typeof webCrypto?.randomUUID === "function") return webCrypto.randomUUID();
  if (typeof webCrypto?.getRandomValues === "function") {
    // crypto.randomUUID is missing outside secure contexts in browsers.
    const bytes = webCrypto.getRandomValues(new Uint8Array(16));
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new TerragentError(
    "This runtime has no WebCrypto random source, so an idempotency key cannot be generated. Pass { idempotencyKey } yourself.",
  );
}

/**
 * Validate a proposal and return its fields in wire form.
 *
 * Amounts are converted to canonical base-unit strings here; a JavaScript
 * `number` is refused. Unknown fields are refused rather than dropped, so a
 * misspelt or unsupported field is never silently ignored.
 */
function normalizeProposal(proposal: unknown): Omit<CreateActionRequestBody, "idempotencyKey"> {
  if (!isRecord(proposal)) {
    throw new TerragentInputError(
      "The proposal must be an object. Build one with transferProposal().",
    );
  }
  assertKnownKeys(proposal, PROPOSAL_KEYS, "proposal");

  const actionType = proposal.actionType;
  if (typeof actionType !== "string" || !(ACTION_TYPES as readonly string[]).includes(actionType)) {
    throw new TerragentInputError(`actionType must be one of: ${ACTION_TYPES.join(", ")}.`);
  }
  const chainId = proposal.chainId;
  if (typeof chainId !== "number" || !Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new TerragentInputError(
      "chainId must be a positive integer, for example 84532 for Base Sepolia.",
    );
  }
  const intent = proposal.intent;
  if (!isRecord(intent)) throw new TerragentInputError("intent must be an object.");
  assertKnownKeys(intent, INTENT_KEYS, "intent");

  const amountBaseUnits = toBaseUnitString(intent.amountBaseUnits, "amountBaseUnits");
  if (BigInt(amountBaseUnits) === 0n) {
    throw new TerragentInputError("amountBaseUnits must be greater than zero.");
  }
  const destination = requireString(intent.destination, "destination");
  if (!EVM_ADDRESS_RE.test(destination)) {
    throw new TerragentInputError(
      "destination must be an EVM address: 0x followed by 40 hexadecimal characters.",
    );
  }
  const description = intent.description;
  if (description !== undefined && typeof description !== "string") {
    throw new TerragentInputError("description must be a string when it is given.");
  }

  return {
    agentId: requireString(proposal.agentId, "agentId"),
    walletId: requireString(proposal.walletId, "walletId"),
    mandateId: requireString(proposal.mandateId, "mandateId"),
    actionType: actionType as ActionType,
    chainId,
    intent: {
      ...(description !== undefined ? { description } : {}),
      assetId: requireString(intent.assetId, "assetId"),
      amountBaseUnits,
      destination,
    },
  };
}

/**
 * Validate a proposal and build the exact JSON body of `POST /v1/actions`.
 * @internal
 */
export function buildCreateActionBody(
  proposal: unknown,
  idempotencyKey: string,
): CreateActionRequestBody {
  return { ...normalizeProposal(proposal), idempotencyKey };
}

/** Input of {@link transferProposal}. */
export interface TransferProposalInput {
  /** The registered agent making the proposal. */
  agentId: string;
  /** The user's wallet the value would leave. Must be the agent's wallet. */
  walletId: string;
  /** The mandate the user confirmed for this agent (`agent.currentMandateId`). */
  mandateId: string;
  /** For example 84532 for Base Sepolia. See `client.meta()`. */
  chainId: number;
  /** An `assetId` from `client.meta()`. */
  assetId: string;
  /**
   * Strictly positive amount in the asset's smallest unit, as a `bigint` or a
   * base-unit integer string. Use `parseUnits("1.5", asset.decimals)`. A
   * JavaScript `number` is rejected.
   */
  amountBaseUnits: BaseUnits;
  /** EVM address that would receive the value. It must be allowed by the mandate. */
  destination: string;
  /** Free text shown to the user with the proposal. Up to 500 characters. */
  description?: string;
}

/**
 * Build a transfer proposal for `client.actions.propose`.
 *
 * This only builds and checks a plain object. It sends nothing, moves nothing
 * and signs nothing: a proposal is a request that Terragent evaluates against
 * the user's mandate, and that the user approves and signs in their own wallet.
 *
 * @throws TerragentInputError when a field is missing or the amount is not an
 * exact base-unit integer.
 */
export function transferProposal(input: TransferProposalInput): ActionProposal {
  if (!isRecord(input)) throw new TerragentInputError("transferProposal needs an object.");
  assertKnownKeys(
    input,
    [
      "agentId",
      "walletId",
      "mandateId",
      "chainId",
      "assetId",
      "amountBaseUnits",
      "destination",
      "description",
    ],
    "transfer proposal",
  );
  return normalizeProposal({
    agentId: input.agentId,
    walletId: input.walletId,
    mandateId: input.mandateId,
    actionType: "TRANSFER",
    chainId: input.chainId,
    intent: {
      ...(input.description !== undefined ? { description: input.description } : {}),
      assetId: input.assetId,
      amountBaseUnits: input.amountBaseUnits,
      destination: input.destination,
    },
  });
}
