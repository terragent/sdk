import { TerragentError, TerragentInputError } from "./errors";
import {
  ACTION_TYPES,
  type BaseUnits,
  type CreateActionRequestBody,
  type SwapActionProposal,
  type TransferActionProposal,
} from "./types";
import { toBaseUnitString } from "./units";

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const PROPOSAL_KEYS = [
  "agentId",
  "walletId",
  "mandateId",
  "actionType",
  "chainId",
  "intent",
  "basedOnMessageId",
];
const INTENT_KEYS = ["description", "assetId", "amountBaseUnits", "destination"];
const SWAP_INTENT_KEYS = [
  "description",
  "assetInId",
  "amountInBaseUnits",
  "assetOutId",
  "minAmountOutBaseUnits",
];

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
function normalizeProposal(
  proposal: unknown,
): Omit<TransferRequestBody, "idempotencyKey"> | Omit<SwapRequestBody, "idempotencyKey"> {
  if (!isRecord(proposal)) {
    throw new TerragentInputError(
      "The proposal must be an object. Build one with transferProposal() or swapProposal().",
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
  const description = intent.description;
  if (description !== undefined && typeof description !== "string") {
    throw new TerragentInputError("description must be a string when it is given.");
  }
  const basedOnMessageId = proposal.basedOnMessageId;
  if (basedOnMessageId !== undefined && typeof basedOnMessageId !== "string") {
    throw new TerragentInputError("basedOnMessageId must be a message id when it is given.");
  }
  const subject = {
    agentId: requireString(proposal.agentId, "agentId"),
    walletId: requireString(proposal.walletId, "walletId"),
    mandateId: requireString(proposal.mandateId, "mandateId"),
    chainId,
  };

  if (actionType === "SWAP") {
    // A swap names what is paid and what is asked for in return, and nothing
    // else: no router, recipient, deadline or fee tier can be sent.
    assertKnownKeys(intent, SWAP_INTENT_KEYS, "swap intent");
    const amountInBaseUnits = toBaseUnitString(intent.amountInBaseUnits, "amountInBaseUnits");
    if (BigInt(amountInBaseUnits) === 0n) {
      throw new TerragentInputError("amountInBaseUnits must be greater than zero.");
    }
    const minAmountOutBaseUnits = toBaseUnitString(
      intent.minAmountOutBaseUnits,
      "minAmountOutBaseUnits",
    );
    if (BigInt(minAmountOutBaseUnits) === 0n) {
      throw new TerragentInputError(
        "minAmountOutBaseUnits must be greater than zero: a swap must state the least it accepts.",
      );
    }
    const assetInId = requireString(intent.assetInId, "assetInId");
    const assetOutId = requireString(intent.assetOutId, "assetOutId");
    if (assetInId === assetOutId) {
      throw new TerragentInputError("assetInId and assetOutId must be different assets.");
    }
    return {
      ...subject,
      actionType: "SWAP",
      intent: {
        ...(description !== undefined ? { description } : {}),
        assetInId,
        amountInBaseUnits,
        assetOutId,
        minAmountOutBaseUnits,
      },
      ...(basedOnMessageId !== undefined ? { basedOnMessageId } : {}),
    };
  }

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

  return {
    ...subject,
    actionType: "TRANSFER",
    intent: {
      ...(description !== undefined ? { description } : {}),
      assetId: requireString(intent.assetId, "assetId"),
      amountBaseUnits,
      destination,
    },
    ...(basedOnMessageId !== undefined ? { basedOnMessageId } : {}),
  };
}

type TransferRequestBody = Extract<CreateActionRequestBody, { actionType: "TRANSFER" }>;
type SwapRequestBody = Extract<CreateActionRequestBody, { actionType: "SWAP" }>;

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
  /**
   * Optional: the id of a message sent to this agent that the proposal is
   * based on. Recorded only; the proposal is checked exactly as without it.
   */
  basedOnMessageId?: string;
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
export function transferProposal(input: TransferProposalInput): TransferActionProposal {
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
      "basedOnMessageId",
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
    ...(input.basedOnMessageId !== undefined ? { basedOnMessageId: input.basedOnMessageId } : {}),
  }) as TransferActionProposal;
}

/** Input of {@link swapProposal}. */
export interface SwapProposalInput {
  /** The registered agent making the proposal. */
  agentId: string;
  /** The user's wallet that pays and that receives. Must be the agent's wallet. */
  walletId: string;
  /** The mandate the user confirmed for this agent (`agent.currentMandateId`). */
  mandateId: string;
  /** A test network that has a swap venue, for example 84532 for Base Sepolia. See `client.meta().swap`. */
  chainId: number;
  /** The asset paid: the network's native asset (`assetInId` of a pair in `client.meta().swap`). */
  assetInId: string;
  /**
   * Exact, strictly positive amount paid, in the smallest unit of the asset in,
   * as a `bigint` or a base-unit integer string. A JavaScript `number` is rejected.
   */
  amountInBaseUnits: BaseUnits;
  /** The asset received (`assetOutId` of the same pair). */
  assetOutId: string;
  /**
   * The least the wallet accepts, in the smallest unit of the asset out. It
   * must be greater than zero. Terragent reads a quote from the venue's quoter
   * contract and refuses a minimum further below it than the user's mandate
   * allows.
   */
  minAmountOutBaseUnits: BaseUnits;
  /** Free text shown to the user with the proposal. Up to 500 characters. */
  description?: string;
  /**
   * Optional: the id of a message sent to this agent that the proposal is
   * based on. Recorded only; the proposal is checked exactly as without it.
   */
  basedOnMessageId?: string;
}

/**
 * Build a swap proposal for `client.actions.propose`: pay an exact amount of
 * the network's native asset, receive at least a minimum of a listed token.
 *
 * Swaps run on **test networks only**, through the venue `client.meta().swap`
 * lists for the chain; on any other network the proposal is recorded and
 * blocked. The user's mandate must allow `SWAP`, list both assets and carry a
 * swap rule. The proposal names no router, pool, recipient or deadline:
 * Terragent builds the transaction, pays the output to the user's own wallet,
 * and the user approves and signs it in that wallet.
 *
 * Like `transferProposal`, this only builds and checks a plain object. It
 * sends nothing, moves nothing and signs nothing.
 *
 * @throws TerragentInputError when a field is missing, an amount is not an
 * exact positive base-unit integer, or both assets are the same.
 */
export function swapProposal(input: SwapProposalInput): SwapActionProposal {
  if (!isRecord(input)) throw new TerragentInputError("swapProposal needs an object.");
  assertKnownKeys(
    input,
    [
      "agentId",
      "walletId",
      "mandateId",
      "chainId",
      "assetInId",
      "amountInBaseUnits",
      "assetOutId",
      "minAmountOutBaseUnits",
      "description",
      "basedOnMessageId",
    ],
    "swap proposal",
  );
  return normalizeProposal({
    agentId: input.agentId,
    walletId: input.walletId,
    mandateId: input.mandateId,
    actionType: "SWAP",
    chainId: input.chainId,
    intent: {
      ...(input.description !== undefined ? { description: input.description } : {}),
      assetInId: input.assetInId,
      amountInBaseUnits: input.amountInBaseUnits,
      assetOutId: input.assetOutId,
      minAmountOutBaseUnits: input.minAmountOutBaseUnits,
    },
    ...(input.basedOnMessageId !== undefined ? { basedOnMessageId: input.basedOnMessageId } : {}),
  }) as SwapActionProposal;
}
