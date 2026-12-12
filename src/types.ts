/**
 * Public types of the Terragent SDK.
 *
 * These mirror version 1 of the Terragent HTTP API contract (`/v1`). They are
 * written out here, rather than imported, so the published package has no
 * dependencies; compile-time tests in `test/conformance.test.ts` fail if any of
 * them drifts from the contract.
 *
 * Conventions on the wire: JSON only, timestamps are ISO-8601 UTC strings,
 * identifiers are UUIDs, and token amounts are integers in base units carried
 * as decimal strings (never floating point).
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Every error code the API can return. */
export const ERROR_CODES = [
  "VALIDATION_FAILED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "INSUFFICIENT_SCOPE",
  "CSRF_REJECTED",
  "NOT_FOUND",
  "CONFLICT",
  "IDEMPOTENCY_KEY_REUSED",
  "INVALID_STATE",
  "PAYLOAD_HASH_MISMATCH",
  "CHALLENGE_INVALID",
  "SIGNATURE_INVALID",
  "RATE_LIMITED",
  "CHAIN_UNAVAILABLE",
  "TRANSACTION_NOT_FOUND",
  "TRANSACTION_MISMATCH",
  "UNSUPPORTED",
  "INTERNAL_ERROR",
  "PLAN_LIMIT_REACHED",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * A field-level problem reported with `VALIDATION_FAILED`. With
 * `PLAN_LIMIT_REACHED` the entries name the limit instead (`limit`, `plan`,
 * `allowed`, `used`, `periodEnd`, `upgradeUrl`); see `TerragentPlanLimitError`.
 */
export interface ErrorDetail {
  path: string;
  message: string;
}

/** A plan: `FREE`, `PRO` or `BUSINESS`. */
export type PlanId = "FREE" | "PRO" | "BUSINESS";

/** The limit named by a `PLAN_LIMIT_REACHED` error. */
export type PlanLimitKind = "ACTIONS_PER_MONTH" | "AGENTS" | "API_KEYS";

/** The JSON body of every error response. */
export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    /** Safe to show to the user. */
    message: string;
    /** Quote this when reporting a problem. */
    requestId: string;
    /** Field-level problems for VALIDATION_FAILED; the limit for PLAN_LIMIT_REACHED. */
    details?: ErrorDetail[];
    /** True when retrying the same request later may succeed. */
    retryable?: boolean;
  };
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/** One page of a cursor-paginated list. `nextCursor` is null on the last page. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** A complete list that the API returns without pagination. */
export interface ItemList<T> {
  items: T[];
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export type ServiceCheck = "ok" | "error" | "not_configured";

/** `GET /v1/health` */
export interface HealthResponse {
  status: "ok" | "degraded";
  version: string;
  environment: string;
  time: string;
  checks: { database: ServiceCheck; rpc: ServiceCheck };
}

/** A `0x`-prefixed EVM address. */
export type EvmAddress = `0x${string}`;

export type ChainFamily =
  "EVM" | "SOLANA" | "BITCOIN" | "TRON" | "SUI" | "APTOS" | "TON" | "COSMOS" | "NEAR";
export type ChainEnvironment = "testnet" | "mainnet";
export type ChainAvailability = "LIVE_TESTNET" | "MAINNET_GATED" | "PLANNED";

/** What must also hold before an execution counts as CONFIRMED: the chain's own tag, or the receipt where it is final. */
export type FinalityGate = "finalized" | "safe" | "receipt";

/** How a chain prices transactions; fee estimates are an upper bound for each. */
export type FeeModel = "EIP1559" | "OP_STACK" | "ARBITRUM" | "AVALANCHE" | "BSC" | "POLYGON_POS";

/** A network this deployment can actually use. */
export interface ChainInfo {
  chainId: number;
  /** CAIP-2 identifier, for example eip155:84532. */
  caip2: string;
  name: string;
  family: "EVM";
  environment: ChainEnvironment;
  /** LIVE_TESTNET for a test network, MAINNET_GATED for a mainnet (usable when the deployment enables mainnet). */
  availability: "LIVE_TESTNET" | "MAINNET_GATED";
  nativeCurrency: { symbol: string; name: string; decimals: number };
  explorerUrl: string;
  /** The chain team's public RPC, rate limited; empty when there is none. */
  defaultRpcUrl: string;
  /** Blocks on top of the inclusion block before an execution can be CONFIRMED. */
  confirmationsRequired: number;
  /** The second condition for CONFIRMED on this chain. */
  finalityGate: FinalityGate;
  feeModel: FeeModel;
  /** Lowest priority fee the chain accepts, in wei, as a decimal string. */
  minPriorityFeeWei: string;
}

/** Why a supported chain cannot execute actions in this deployment right now. */
export type ChainUnavailableReason = "MAINNET_DISABLED" | "RPC_NOT_CONFIGURED";

/** A supported chain, with whether this deployment can execute actions on it now. */
export interface MetaChainDto extends ChainInfo {
  executable: boolean;
  unavailableReasons: ChainUnavailableReason[];
}

export type AssetKind = "NATIVE" | "ERC20";

/** An asset on the supported list. Anything not listed cannot be proposed. */
export interface AssetInfo {
  /** CAIP-19 style identifier: eip155:<chainId>/native or eip155:<chainId>/erc20:<address>. */
  assetId: string;
  chainId: number;
  kind: AssetKind;
  symbol: string;
  name: string;
  decimals: number;
  /** Lowercase contract address for ERC-20 assets, null for the native asset. */
  contractAddress: EvmAddress | null;
  /** True when the asset has no real-world value. */
  isTestAsset: boolean;
}

/** A roadmap entry. `PLANNED` entries are not available. */
export interface RoadmapNetwork {
  name: string;
  family: ChainFamily;
  phase: 1 | 2 | 3;
  availability: ChainAvailability;
  note: string;
}

/** Action categories a mandate can name. */
export const ACTION_TYPES = ["TRANSFER", "SWAP"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** One pair a swap venue trades, and the one pool it goes through. */
export interface MetaSwapPair {
  /** What the wallet pays: the chain's native currency. */
  assetInId: string;
  /** What the wallet receives. */
  assetOutId: string;
  /** Uniswap V3 fee tier of the pool, in hundredths of a basis point (3000 = 0.30%). */
  feeTier: number;
  /** EIP-55 checksummed. */
  pool: string;
}

/** A reviewed swap venue: the only contracts a SWAP on that chain may call or quote from. */
export interface MetaSwapVenue {
  venueId: "UNISWAP_V3_SWAPROUTER02";
  name: string;
  chainId: number;
  /** The router a swap transaction is sent to. EIP-55 checksummed. */
  router: string;
  /** The contract quotes are read from. EIP-55 checksummed. */
  quoter: string;
  /** EIP-55 checksummed. */
  wrappedNative: string;
  pairs: MetaSwapPair[];
  /** The venue's own deployment page the addresses were taken from. */
  source: string;
  /** Whether a swap can run there now: the chain is executable (it has an RPC endpoint). */
  executable: boolean;
}

/** What a SWAP can be in this deployment. */
export interface MetaSwap {
  /**
   * SWAP executes on test networks only. This is a gate in code, in both
   * control engines: `mainnetEnabled` does not lift it.
   */
  testnetOnly: true;
  /** One per test network that has a verified venue. No mainnet is ever listed. */
  venues: MetaSwapVenue[];
  /** Seconds after it is proposed that a swap's transaction stays valid on chain. */
  deadlineSeconds: number;
  /** Signing is refused with less than this many seconds left before that deadline. */
  minDeadlineRemainingSeconds: number;
  /** A quote older than this many seconds blocks the swap. */
  quoteMaxAgeSeconds: number;
  /** The largest `swap.maxSlippageBps` a mandate may set. */
  maxSlippageBpsLimit: number;
}

/** `GET /v1/meta`: what this deployment actually supports. */
export interface MetaResponse {
  apiVersion: "v1";
  environment: string;
  /** Whether this deployment executes on mainnets. */
  mainnetEnabled: boolean;
  chains: MetaChainDto[];
  assets: AssetInfo[];
  roadmapNetworks: RoadmapNetwork[];
  /**
   * `executable` is true when the type has a reviewed path in at least one
   * environment; `environments` says which. SWAP is `["testnet"]` only.
   */
  actionTypes: { type: ActionType; executable: boolean; environments: ChainEnvironment[] }[];
  /** The limits of SWAP: test networks only, and the venues it may use. */
  swap: MetaSwap;
  simulation: { supported: boolean; method: string; limitations: string[] };
  /** Whether the Research Agent can add an AI-written summary. */
  researchSummary: { enabled: boolean; model: string | null };
  timeouts: {
    challengeSeconds: number;
    approvalSeconds: number;
    readyToSignSeconds: number;
    signingSeconds: number;
  };
}

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

export type AgentRole =
  "RESEARCH" | "TRADING" | "DEFI" | "PORTFOLIO" | "RISK_GUARDIAN" | "EXECUTION" | "EXTERNAL";
export type AgentStatus = "ACTIVE" | "PAUSED" | "REVOKED";
export type ApprovalMode = "MANUAL" | "BOUNDED_AUTONOMOUS";

export interface Agent {
  id: string;
  name: string;
  description: string;
  avatar: string;
  /** Always `EXTERNAL` for an agent registered with an API key. */
  agentType: AgentRole;
  status: AgentStatus;
  approvalMode: ApprovalMode;
  walletId: string;
  /**
   * The mandate the user has confirmed for this agent, or null. An agent with
   * no confirmed mandate has no authority: its proposals are blocked.
   */
  currentMandateId: string | null;
  configurationVersion: number;
  /** Set when the agent was registered through the developer API. */
  developerProjectId: string | null;
  lastActiveAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Input of `client.agents.register`. The agent is always registered as EXTERNAL. */
export interface RegisterAgentInput {
  /** 2 to 60 characters. */
  name: string;
  /** Up to 500 characters. */
  description?: string;
  /** Id of one of the user's wallets, copied from the Terragent app. */
  walletId: string;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Every status an action can have. An action only ever moves forward through
 * these; see the README for the lifecycle.
 */
export const ACTION_STATUSES = [
  "DRAFT",
  "PROPOSED",
  "VALIDATING",
  "BLOCKED",
  "SIMULATING",
  "AWAITING_APPROVAL",
  "APPROVED",
  "READY_TO_SIGN",
  "SIGNING",
  "SUBMITTED",
  "PENDING_CONFIRMATION",
  "CONFIRMED",
  "FAILED",
  "EXPIRED",
  "CANCELLED",
  "REJECTED",
  "REVOKED",
] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

/** Statuses an action never leaves. */
export const TERMINAL_ACTION_STATUSES = [
  "BLOCKED",
  "CONFIRMED",
  "FAILED",
  "EXPIRED",
  "CANCELLED",
  "REJECTED",
  "REVOKED",
] as const satisfies readonly ActionStatus[];
export type TerminalActionStatus = (typeof TERMINAL_ACTION_STATUSES)[number];

/**
 * An amount in an asset's smallest unit: a `bigint`, or a canonical decimal
 * integer string such as `"1500000"`. Never a JavaScript `number`.
 */
export type BaseUnits = string | bigint;

/** What a transfer proposal asks for. */
export interface TransferIntent {
  /** Free text shown to the user. Up to 500 characters. Never interpreted. */
  description?: string;
  /** An `assetId` from `client.meta()`. */
  assetId: string;
  /** Strictly positive amount in base units. Use `parseUnits` to build it. */
  amountBaseUnits: BaseUnits;
  /** EVM address. Mixed-case addresses must carry a valid EIP-55 checksum. */
  destination: string;
}

/**
 * What a swap proposal asks for: what is paid, how much, what is received and
 * the least that is acceptable. It names no router, pool, fee tier, recipient
 * or deadline: Terragent takes those from its own registry, the user's wallet
 * and its own clock. Swaps run on test networks only (`client.meta().swap`).
 */
export interface SwapIntent {
  /** Free text shown to the user. Up to 500 characters. Never interpreted. */
  description?: string;
  /** The asset the wallet pays: the network's native asset, an `assetInId` from `client.meta().swap`. */
  assetInId: string;
  /** Exact, strictly positive amount paid, in base units of the asset in. */
  amountInBaseUnits: BaseUnits;
  /** The asset the wallet receives: an `assetOutId` from `client.meta().swap`. */
  assetOutId: string;
  /**
   * The least the wallet accepts, in base units of the asset out. The user's
   * mandate sets how far below the on-chain quote this may be; a lower minimum
   * is refused.
   */
  minAmountOutBaseUnits: BaseUnits;
}

/** A request to send an asset to an address. */
export interface TransferActionProposal {
  agentId: string;
  walletId: string;
  mandateId: string;
  actionType: "TRANSFER";
  chainId: number;
  intent: TransferIntent;
  /**
   * Optional: the id of a message sent to this agent (a research report from
   * the user's Research Agent) that the proposal is based on. It is recorded
   * with the action and grants nothing: the proposal is checked exactly as
   * without it.
   */
  basedOnMessageId?: string;
}

/** A request to swap the native asset for a listed token. Test networks only. */
export interface SwapActionProposal {
  agentId: string;
  walletId: string;
  mandateId: string;
  actionType: "SWAP";
  chainId: number;
  intent: SwapIntent;
  /**
   * Optional: the id of a message sent to this agent that the proposal is
   * based on. Recorded only; the proposal is checked exactly as without it.
   */
  basedOnMessageId?: string;
}

/**
 * A request for a financial action. It carries an intent, never a raw
 * transaction: Terragent builds the transaction itself from the intent. The
 * intent's shape follows the action type.
 */
export type ActionProposal = TransferActionProposal | SwapActionProposal;

/** The exact JSON body of `POST /v1/actions`. */
export type CreateActionRequestBody =
  | {
      agentId: string;
      walletId: string;
      mandateId: string;
      actionType: "TRANSFER";
      chainId: number;
      intent: {
        description?: string;
        assetId: string;
        amountBaseUnits: string;
        destination: string;
      };
      idempotencyKey: string;
      basedOnMessageId?: string;
    }
  | {
      agentId: string;
      walletId: string;
      mandateId: string;
      actionType: "SWAP";
      chainId: number;
      intent: {
        description?: string;
        assetInId: string;
        amountInBaseUnits: string;
        assetOutId: string;
        minAmountOutBaseUnits: string;
      };
      idempotencyKey: string;
      basedOnMessageId?: string;
    };

/** The exact JSON body the SDK sends to `POST /v1/agents`. */
export interface RegisterAgentRequestBody {
  name: string;
  description?: string;
  agentType: "EXTERNAL";
  walletId: string;
}

/**
 * What was asked for. For a SWAP, `assetId` and `amountBaseUnits` are the
 * asset and the exact amount the wallet pays, and `destination` is the address
 * the output goes to, which is always the wallet itself; the rest of the swap
 * is in `Action.swap`.
 */
export interface ActionIntent {
  description: string;
  assetId: string;
  amountBaseUnits: string;
  /** EIP-55 checksummed. */
  destination: string;
}

/** The swap part of a SWAP action: what is received, and what Terragent added. */
export interface ActionSwap {
  /** The asset the wallet would receive. */
  assetOutId: string;
  /** Null if that asset is not on the supported list. */
  assetOut: { symbol: string; decimals: number; isTestAsset: boolean } | null;
  /** The least the wallet accepts, in base units of the asset out. */
  minAmountOutBaseUnits: string;
  /** Exact decimal rendering of the minimum, or null if the asset is unknown. */
  minAmountOutFormatted: string | null;
  /**
   * When the swap's transaction stops being valid on chain. Set by Terragent
   * when the swap was proposed; part of the payload the user approves.
   */
  deadlineAt: string | null;
  /** The reviewed venue on this chain. Null when the chain has none: the swap is blocked. */
  venue: {
    venueId: "UNISWAP_V3_SWAPROUTER02";
    name: string;
    /** EIP-55 checksummed. */
    router: string;
    /** EIP-55 checksummed. */
    quoter: string;
  } | null;
  /** The one pool this pair goes through. Null when the pair has none: the swap is blocked. */
  pool: { feeTier: number; address: string } | null;
}

/** SWAP only: what the minimum amount out was checked against at one evaluation. */
export interface PolicySwapEvaluation {
  /** The mandate's maximum slippage in basis points. Null when it has no readable swap rule. */
  maxSlippageBps: number | null;
  /** The quote that was used. Null when no usable quote was available. */
  quote: { amountOut: string; blockNumber: string; quotedAt: string } | null;
  /** The least minimum the mandate accepts for that quote, in base units. Null without a quote. */
  requiredMinAmountOut: string | null;
}

export interface Action {
  id: string;
  agentId: string;
  agentName: string;
  walletId: string;
  mandateId: string;
  actionType: ActionType;
  chainId: number;
  intent: ActionIntent;
  /**
   * Present for a SWAP, null for every other action type (and for a SWAP
   * recorded before 12 December 2026 with a transfer-shaped intent).
   */
  swap: ActionSwap | null;
  /** Null if the asset is not on the supported list. */
  asset: { symbol: string; decimals: number; isTestAsset: boolean } | null;
  /** Exact decimal rendering of the amount, or null if the asset is unknown. */
  amountFormatted: string | null;
  status: ActionStatus;
  /** Machine-readable reason for the current status, when there is one. */
  statusReason: string | null;
  payloadHash: string | null;
  correlationId: string;
  /** When the current waiting state lapses (approval, ready to sign, signing). */
  stateExpiresAt: string | null;
  submittedByType: "USER" | "API_KEY";
  createdAt: string;
  updatedAt: string;
}

export type ControlStage = "PROPOSAL" | "APPROVAL" | "PRE_SIGN";

export type PolicyDecision =
  "ALLOW" | "REQUIRE_APPROVAL" | "DENY" | "EXPIRED" | "REVOKED" | "INDETERMINATE";

export type PolicyReasonCode =
  | "WITHIN_MANDATE"
  | "MANUAL_APPROVAL_REQUIRED"
  | "ABOVE_APPROVAL_THRESHOLD"
  | "MANDATE_REVOKED"
  | "MANDATE_EXPIRED"
  | "MANDATE_NOT_YET_ACTIVE"
  | "MANDATE_NOT_ACTIVE"
  | "MANDATE_SUBJECT_MISMATCH"
  | "EMERGENCY_STOP_ACTIVE"
  | "AGENT_REVOKED"
  | "AGENT_NOT_ACTIVE"
  | "AGENT_ON_OPERATOR_HOLD"
  | "AGENT_ROLE_CANNOT_PROPOSE"
  | "WALLET_NOT_ACTIVE"
  | "WALLET_NOT_VERIFIED"
  | "ACTION_TYPE_NOT_PERMITTED"
  | "ACTION_TYPE_UNSUPPORTED"
  | "CHAIN_NOT_ALLOWED"
  | "CHAIN_UNSUPPORTED"
  | "MAINNET_DISABLED"
  | "ASSET_UNKNOWN"
  | "ASSET_DENIED"
  | "ASSET_NOT_ALLOWED"
  | "ASSET_CHAIN_MISMATCH"
  | "DESTINATION_NOT_APPROVED"
  | "DESTINATION_DENIED"
  | "AMOUNT_INVALID"
  | "AMOUNT_EXCEEDS_SINGLE_ACTION_LIMIT"
  | "DAILY_LIMIT_EXCEEDED"
  | "WEEKLY_LIMIT_EXCEEDED"
  | "ACTION_COUNT_LIMIT_EXCEEDED"
  | "USAGE_UNAVAILABLE"
  | "RESERVE_REQUIREMENT_NOT_MET"
  | "INSUFFICIENT_BALANCE"
  | "BALANCE_UNAVAILABLE"
  | "FEE_EXCEEDS_CEILING"
  | "FEE_ESTIMATE_UNAVAILABLE"
  | "OUTSIDE_TIME_WINDOW"
  | "TRANSACTION_NOT_DECODED"
  | "DECODED_TRANSACTION_MISMATCH"
  | "SWAP_TESTNET_ONLY"
  | "SWAP_INTENT_UNREADABLE"
  | "SWAP_VENUE_UNSUPPORTED"
  | "SWAP_PAIR_UNSUPPORTED"
  | "SWAP_RECIPIENT_NOT_WALLET"
  | "SWAP_RULE_MISSING"
  | "SWAP_QUOTE_UNAVAILABLE"
  | "SWAP_QUOTE_STALE"
  | "SWAP_POOL_LIQUIDITY_EXHAUSTED"
  | "SWAP_SLIPPAGE_EXCEEDED";

export type CheckOutcome = "PASS" | "FAIL" | "REQUIRE_APPROVAL" | "INDETERMINATE";

export interface PolicyCheck {
  /** Stable identifier of the rule, for example "single-action-limit". */
  id: string;
  outcome: CheckOutcome;
  reasonCode: PolicyReasonCode | null;
  /** Plain-language explanation shown to the user. */
  detail: string;
}

/** One run of the user's mandate against the action. */
export interface PolicyEvaluation {
  id: string;
  stage: ControlStage;
  decision: PolicyDecision;
  reasonCodes: string[];
  checks: PolicyCheck[];
  mandateVersion: number;
  engineVersion: number;
  /**
   * SWAP only: the mandate's maximum slippage, the quote the minimum amount
   * out was checked against at this stage, and the least minimum that quote
   * allowed. Null for other action types and for evaluations that never
   * reached the swap rules.
   */
  swap: PolicySwapEvaluation | null;
  createdAt: string;
}

export type RiskDecision = "PASS" | "REQUIRE_APPROVAL" | "VETO" | "INDETERMINATE";
export type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type RiskReasonCode =
  | "UNSUPPORTED_ACTION_TYPE"
  | "UNKNOWN_CHAIN"
  | "MAINNET_DISABLED"
  | "UNKNOWN_ASSET"
  | "TRANSACTION_MISSING"
  | "UNKNOWN_TRANSACTION_TYPE"
  | "INTENT_TRANSACTION_MISMATCH"
  | "UNEXPECTED_TOKEN_APPROVAL"
  | "UNLIMITED_TOKEN_APPROVAL"
  | "UNAPPROVED_DESTINATION"
  | "SELF_TRANSFER"
  | "DESTINATION_IS_CONTRACT"
  | "DESTINATION_CODE_UNKNOWN"
  | "SIMULATION_REVERTED"
  | "SIMULATION_UNAVAILABLE"
  | "SIMULATION_STALE"
  | "SIMULATION_PAYLOAD_MISMATCH"
  | "ABNORMAL_FEE"
  | "FEE_UNAVAILABLE"
  | "DUPLICATE_REQUEST"
  | "UNUSUAL_REQUEST_FREQUENCY"
  | "HISTORY_UNAVAILABLE"
  | "NEW_DESTINATION"
  | "SWAP_TESTNET_ONLY"
  | "UNKNOWN_SWAP_ROUTER"
  | "SWAP_ROUTER_NOT_CONTRACT"
  | "SWAP_ROUTER_CODE_UNKNOWN"
  | "SWAP_RECIPIENT_NOT_WALLET"
  | "SWAP_DEADLINE_TOO_CLOSE"
  | "SWAP_DEADLINE_OUT_OF_BOUNDS";

export interface RiskCheck {
  id: string;
  outcome: RiskDecision;
  level: RiskLevel;
  reasonCode: RiskReasonCode | null;
  detail: string;
}

/** One run of the independent risk rules against the action. */
export interface RiskAssessment {
  id: string;
  stage: ControlStage;
  decision: RiskDecision;
  riskLevel: RiskLevel;
  reasonCodes: string[];
  checks: RiskCheck[];
  ruleSetVersion: number;
  createdAt: string;
}

export type SimulationStatus = "SUCCESS" | "REVERTED" | "UNAVAILABLE" | "UNSUPPORTED";

export interface Simulation {
  id: string;
  stage: ControlStage;
  status: SimulationStatus;
  provider: string;
  payloadHash: string;
  /** Upper-bound network fee in wei, when the simulation succeeded. */
  feeEstimateWei: string | null;
  gasLimit: string | null;
  blockNumber: string | null;
  revertReason: string | null;
  error: string | null;
  createdAt: string;
}

/** The user's decision on an action. Only the user can make it, in the Terragent app. */
export interface Approval {
  id: string;
  actionId: string;
  decision: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
  /** The payload this approval is for. Approving anything else is rejected. */
  requestedPayloadHash: string;
  approvedPayloadHash: string | null;
  requestedBy: ("POLICY" | "RISK")[];
  expiresAt: string;
  decidedAt: string | null;
  createdAt: string;
}

export type ExecutionStatus =
  | "SIGNING"
  | "SUBMITTED"
  | "PENDING_CONFIRMATION"
  | "CONFIRMED"
  | "FAILED"
  | "CANCELLED"
  | "EXPIRED";

/** The on-chain side of an action, once the user has started signing. */
export interface Execution {
  id: string;
  actionId: string;
  chainId: number;
  status: ExecutionStatus;
  /** Present only once the transaction was read back from the chain and matched. */
  transactionHash: string | null;
  explorerUrl: string | null;
  payloadHash: string;
  signingStartedAt: string;
  submittedAt: string | null;
  confirmedAt: string | null;
  blockNumber: string | null;
  confirmations: number | null;
  /** Actual network fee paid in wei, from the receipt. */
  feePaidWei: string | null;
  /**
   * SWAP only: what the wallet received of the asset out, in base units, as
   * read from the Transfer events of the mined transaction's own receipt.
   * Null until that read was made, and for other action types.
   */
  swapAmountOutBaseUnits: string | null;
  failureCode: string | null;
  lastCheckedAt: string | null;
}

/** The exact fields of the EVM transaction Terragent built for the intent. */
export interface EvmTransactionRequest {
  chainId: number;
  from: EvmAddress;
  to: EvmAddress;
  /** Native value in wei, base-unit string. */
  valueWei: string;
  /** Calldata, lowercase 0x hex. "0x" for a plain native transfer. */
  data: `0x${string}`;
}

export type DecodedTransaction =
  | { kind: "NATIVE_TRANSFER"; recipient: EvmAddress; amount: string }
  | { kind: "ERC20_TRANSFER"; token: EvmAddress; recipient: EvmAddress; amount: string }
  | {
      kind: "ERC20_APPROVE";
      token: EvmAddress;
      spender: EvmAddress;
      amount: string;
      unlimited: boolean;
    }
  | {
      /**
       * SwapRouter02 `multicall(deadline, [exactInputSingle(...)])`: one
       * exact-input swap through one Uniswap V3 pool. Every field of the
       * calldata is here; none is checked against a registry by the decoder.
       */
      kind: "UNISWAP_V3_EXACT_INPUT_SINGLE";
      /** The contract the transaction calls. */
      router: EvmAddress;
      /** The multicall deadline: unix seconds, decimal string. */
      deadline: string;
      tokenIn: EvmAddress;
      tokenOut: EvmAddress;
      /** Pool fee tier, in hundredths of a basis point. */
      fee: number;
      recipient: EvmAddress;
      amountIn: string;
      amountOutMinimum: string;
      sqrtPriceLimitX96: string;
      /** Native value sent with the call, in wei. */
      valueWei: string;
    }
  | { kind: "UNKNOWN"; to: EvmAddress; selector: string | null; reason: string };

/** An action with everything the control plane recorded about it. */
export interface ActionDetail extends Action {
  /** The exact transaction the server built for the intent. */
  transactionRequest: EvmTransactionRequest | null;
  decodedTransaction: DecodedTransaction | null;
  policyEvaluations: PolicyEvaluation[];
  riskAssessments: RiskAssessment[];
  simulations: Simulation[];
  approval: Approval | null;
  execution: Execution | null;
  /** The message the proposal cited, or null. For the record only: it changed no check. */
  basedOnMessage?: AgentMessageReference | null;
}

/** A message a proposal cited: a research report sent to the proposing agent. */
export interface AgentMessageReference {
  id: string;
  type: "RESEARCH_HANDOFF";
  fromAgentId: string;
  fromAgentName: string;
  reportId: string;
  createdAt: string;
}

/** The JSON body of a successful `POST /v1/actions`. */
export interface CreateActionResponse {
  action: ActionDetail;
  /** True when the idempotency key was seen before and the first result was returned. */
  idempotentReplay: boolean;
}

/** Result of `client.actions.propose`. */
export interface ProposeActionResult extends CreateActionResponse {
  /**
   * The idempotency key this proposal was sent with. Pass the same key again to
   * repeat the same proposal safely.
   */
  idempotencyKey: string;
}

/** Filters of `client.actions.list`. */
export interface ListActionsParams {
  agentId?: string;
  status?: ActionStatus;
  /** Page size, 1 to 100. The API defaults to 25. */
  limit?: number;
  /** `nextCursor` of the previous page. */
  cursor?: string;
}
