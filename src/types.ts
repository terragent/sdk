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

/** `GET /v1/meta`: what this deployment actually supports. */
export interface MetaResponse {
  apiVersion: "v1";
  environment: string;
  /** Whether this deployment executes on mainnets. */
  mainnetEnabled: boolean;
  chains: MetaChainDto[];
  assets: AssetInfo[];
  roadmapNetworks: RoadmapNetwork[];
  /** `executable` is false for a type that is named but cannot be executed yet. */
  actionTypes: { type: ActionType; executable: boolean }[];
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
 * A request for a financial action. It carries an intent, never a raw
 * transaction: Terragent builds the transaction itself from the intent.
 */
export interface ActionProposal {
  agentId: string;
  walletId: string;
  mandateId: string;
  actionType: ActionType;
  chainId: number;
  intent: TransferIntent;
}

/** The exact JSON body of `POST /v1/actions`. */
export interface CreateActionRequestBody {
  agentId: string;
  walletId: string;
  mandateId: string;
  actionType: ActionType;
  chainId: number;
  intent: {
    description?: string;
    assetId: string;
    amountBaseUnits: string;
    destination: string;
  };
  idempotencyKey: string;
}

/** The exact JSON body the SDK sends to `POST /v1/agents`. */
export interface RegisterAgentRequestBody {
  name: string;
  description?: string;
  agentType: "EXTERNAL";
  walletId: string;
}

export interface ActionIntent {
  description: string;
  assetId: string;
  amountBaseUnits: string;
  /** EIP-55 checksummed. */
  destination: string;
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
  | "DECODED_TRANSACTION_MISMATCH";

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
  | "NEW_DESTINATION";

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
