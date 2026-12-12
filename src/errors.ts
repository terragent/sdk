import type { ErrorCode, ErrorDetail, PlanId, PlanLimitKind } from "./types";

/**
 * Error classes thrown by the SDK.
 *
 * ```
 * TerragentError
 * ├─ TerragentInputError                 invalid argument; nothing was sent
 * ├─ TerragentApiError                   the API answered with an error
 * │  ├─ TerragentAuthenticationError     UNAUTHENTICATED
 * │  ├─ TerragentInsufficientScopeError  INSUFFICIENT_SCOPE
 * │  ├─ TerragentValidationError         VALIDATION_FAILED
 * │  ├─ TerragentRateLimitError          RATE_LIMITED
 * │  ├─ TerragentIdempotencyKeyReusedError  IDEMPOTENCY_KEY_REUSED
 * │  ├─ TerragentNotFoundError           NOT_FOUND
 * │  └─ TerragentPlanLimitError          PLAN_LIMIT_REACHED
 * ├─ TerragentConnectionError            no response was received
 * │  └─ TerragentTimeoutError            no response within the timeout
 * ├─ TerragentAbortError                 the caller's AbortSignal fired
 * └─ TerragentWebhookSignatureError      a webhook delivery that must not be trusted (webhooks.ts)
 * ```
 *
 * No error ever contains the API key: every message, cause and server-provided
 * string is redacted before it reaches these classes.
 */

const ERROR_BRAND = Symbol.for("terragent.sdk.error");
const API_ERROR_BRAND = Symbol.for("terragent.sdk.apiError");

/**
 * Put the class name on the prototype, so it is already there when the engine
 * builds the stack trace header, and so it survives minification.
 *
 * @internal
 */
export function setErrorName(errorClass: { prototype: Error }, name: string): void {
  Object.defineProperty(errorClass.prototype, "name", {
    value: name,
    writable: true,
    configurable: true,
  });
}

/** Base class of every error the SDK throws. */
export class TerragentError extends Error {
  static {
    setErrorName(this, "TerragentError");
  }

  /**
   * Set on errors thrown by `client.actions.propose`: the idempotency key the
   * proposal was sent with. Propose again with the same key to retry safely.
   */
  declare idempotencyKey?: string;

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }

  /** @internal */
  get [ERROR_BRAND](): true {
    return true;
  }

  /** A plain, secret-free rendering for logs. */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      message: this.message,
      ...(this.idempotencyKey !== undefined ? { idempotencyKey: this.idempotencyKey } : {}),
    };
  }
}

/**
 * An argument was rejected before any request was sent: a malformed API key,
 * a JavaScript `number` used as an amount, an invalid idempotency key, and so
 * on. Fix the call; retrying will not help.
 */
export class TerragentInputError extends TerragentError {
  static {
    setErrorName(this, "TerragentInputError");
  }

  constructor(message: string) {
    super(message);
  }
}

/** `code` of a {@link TerragentApiError}. */
export type ApiErrorCode = ErrorCode | "UNKNOWN_ERROR";

/** @internal */
export interface ApiErrorInit {
  status: number;
  code: ApiErrorCode;
  serverCode: string | null;
  requestId: string | null;
  details: ErrorDetail[];
  retryable: boolean;
  retryAfterSeconds: number | null;
  method: string;
  path: string;
  rawBody: string | null;
}

/**
 * The API answered with an error.
 *
 * `message` is the API's own message, which is safe to show to a user.
 */
export class TerragentApiError extends TerragentError {
  static {
    setErrorName(this, "TerragentApiError");
  }

  /** HTTP status of the response. */
  readonly status: number;
  /**
   * One of the API's error codes. `UNKNOWN_ERROR` when the response was not a
   * Terragent error (for example an HTML page from a proxy) or carried a code
   * this version of the SDK does not know; see `serverCode`.
   */
  readonly code: ApiErrorCode;
  /** The `code` string exactly as the API sent it, or null if it sent none. */
  readonly serverCode: string | null;
  /** Quote this when reporting a problem. Null if the response carried none. */
  readonly requestId: string | null;
  /** Field-level problems. Empty unless the API reported some. */
  readonly details: ErrorDetail[];
  /** True when sending the same request again later may succeed. */
  readonly retryable: boolean;
  /** The `Retry-After` header in seconds, when the response carried one. */
  readonly retryAfterSeconds: number | null;
  /** HTTP method of the failed request. */
  readonly method: string;
  /** Path of the failed request, for example `/v1/actions`. */
  readonly path: string;
  /**
   * Start of the response body when it was not a Terragent error envelope,
   * to help diagnose proxies and gateways. Null otherwise.
   */
  readonly rawBody: string | null;

  constructor(message: string, init: ApiErrorInit) {
    super(message);
    this.status = init.status;
    this.code = init.code;
    this.serverCode = init.serverCode;
    this.requestId = init.requestId;
    this.details = init.details;
    this.retryable = init.retryable;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.method = init.method;
    this.path = init.path;
    this.rawBody = init.rawBody;
  }

  /** @internal */
  get [API_ERROR_BRAND](): true {
    return true;
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      status: this.status,
      code: this.code,
      serverCode: this.serverCode,
      requestId: this.requestId,
      details: this.details,
      retryable: this.retryable,
      retryAfterSeconds: this.retryAfterSeconds,
      method: this.method,
      path: this.path,
    };
  }
}

/** `UNAUTHENTICATED`: the API key is missing, unknown, expired or revoked. */
export class TerragentAuthenticationError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentAuthenticationError");
  }

  declare readonly code: "UNAUTHENTICATED";

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
  }
}

/** `INSUFFICIENT_SCOPE`: the API key does not hold the scope this call needs. */
export class TerragentInsufficientScopeError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentInsufficientScopeError");
  }

  declare readonly code: "INSUFFICIENT_SCOPE";

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
  }
}

/** `VALIDATION_FAILED`: the request was malformed. See `details` for the fields. */
export class TerragentValidationError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentValidationError");
  }

  declare readonly code: "VALIDATION_FAILED";

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
  }
}

/**
 * `RATE_LIMITED`: too many requests. The SDK has already retried safe
 * requests; wait `retryAfterSeconds` (when present) before trying again.
 */
export class TerragentRateLimitError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentRateLimitError");
  }

  declare readonly code: "RATE_LIMITED";

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
  }
}

/**
 * `IDEMPOTENCY_KEY_REUSED`: this idempotency key was already used for a
 * different proposal. Use a new key for a new proposal.
 */
export class TerragentIdempotencyKeyReusedError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentIdempotencyKeyReusedError");
  }

  declare readonly code: "IDEMPOTENCY_KEY_REUSED";

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
  }
}

/**
 * `NOT_FOUND`: the resource does not exist or belongs to someone else. The API
 * reports both the same way.
 */
export class TerragentNotFoundError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentNotFoundError");
  }

  declare readonly code: "NOT_FOUND";

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
  }
}

const PLAN_LIMIT_KINDS: readonly string[] = ["ACTIONS_PER_MONTH", "AGENTS", "API_KEYS"];
const PLAN_IDS: readonly string[] = ["FREE", "PRO", "BUSINESS"];

function detailValue(details: readonly ErrorDetail[], path: string): string | null {
  const entry = details.find((detail) => detail.path === path);
  return entry === undefined ? null : entry.message;
}

function wholeNumber(value: string | null): number | null {
  if (value === null || !/^[0-9]{1,15}$/.test(value)) return null;
  return Number(value);
}

/**
 * `PLAN_LIMIT_REACHED` (HTTP 402): the account's plan does not allow this. No
 * action, agent or key was created. Retrying will not help until the user
 * upgrades (`upgradeUrl`), the usage period ends (`periodEnd`), or an agent or
 * key is removed. The fields come from the error's `details`; each is null if
 * the API did not send it.
 */
export class TerragentPlanLimitError extends TerragentApiError {
  static {
    setErrorName(this, "TerragentPlanLimitError");
  }

  declare readonly code: "PLAN_LIMIT_REACHED";
  /** Which limit: `ACTIONS_PER_MONTH`, `AGENTS` or `API_KEYS`. */
  readonly limit: PlanLimitKind | null;
  /** The plan in force: `FREE`, `PRO` or `BUSINESS`. */
  readonly plan: PlanId | null;
  /** The plan's number for that limit. */
  readonly allowed: number | null;
  /** How many were used or exist. */
  readonly used: number | null;
  /** `ACTIONS_PER_MONTH` only: when the monthly allowance resets (ISO-8601). */
  readonly periodEnd: string | null;
  /** Path of the page where the user can upgrade, for example `/app/billing`. */
  readonly upgradeUrl: string | null;

  constructor(message: string, init: ApiErrorInit) {
    super(message, init);
    const limit = detailValue(init.details, "limit");
    const plan = detailValue(init.details, "plan");
    this.limit =
      limit !== null && PLAN_LIMIT_KINDS.includes(limit) ? (limit as PlanLimitKind) : null;
    this.plan = plan !== null && PLAN_IDS.includes(plan) ? (plan as PlanId) : null;
    this.allowed = wholeNumber(detailValue(init.details, "allowed"));
    this.used = wholeNumber(detailValue(init.details, "used"));
    this.periodEnd = detailValue(init.details, "periodEnd");
    this.upgradeUrl = detailValue(init.details, "upgradeUrl");
  }

  override toJSON(): Record<string, unknown> {
    return {
      ...super.toJSON(),
      limit: this.limit,
      plan: this.plan,
      allowed: this.allowed,
      used: this.used,
      periodEnd: this.periodEnd,
      upgradeUrl: this.upgradeUrl,
    };
  }
}

/**
 * No response was received: DNS, TLS, a dropped connection, and so on. For a
 * request that is not retried automatically (agent registration), the API may
 * or may not have processed it.
 */
export class TerragentConnectionError extends TerragentError {
  static {
    setErrorName(this, "TerragentConnectionError");
  }

  /** HTTP method of the failed request. */
  readonly method: string;
  /** Path of the failed request. */
  readonly path: string;

  constructor(message: string, init: { method: string; path: string; cause?: unknown }) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.method = init.method;
    this.path = init.path;
  }

  override toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), method: this.method, path: this.path };
  }
}

/** No response arrived within `timeoutMs`. */
export class TerragentTimeoutError extends TerragentConnectionError {
  static {
    setErrorName(this, "TerragentTimeoutError");
  }

  /** The timeout that elapsed, in milliseconds. */
  readonly timeoutMs: number;

  constructor(message: string, init: { method: string; path: string; timeoutMs: number }) {
    super(message, init);
    this.timeoutMs = init.timeoutMs;
  }

  override toJSON(): Record<string, unknown> {
    return { ...super.toJSON(), timeoutMs: this.timeoutMs };
  }
}

/** The `AbortSignal` passed by the caller fired. */
export class TerragentAbortError extends TerragentError {
  static {
    setErrorName(this, "TerragentAbortError");
  }

  constructor(message = "The request was aborted by the caller.") {
    super(message);
  }
}

function hasBrand(value: unknown, brand: symbol): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<symbol, unknown>)[brand] === true
  );
}

/**
 * True for any error thrown by this SDK. Unlike `instanceof`, this also works
 * when two copies of the package are loaded (for example ESM and CommonJS).
 */
export function isTerragentError(value: unknown): value is TerragentError {
  return hasBrand(value, ERROR_BRAND);
}

/**
 * True for an error returned by the API, optionally with a specific code:
 * `isTerragentApiError(error, "RATE_LIMITED")`.
 */
export function isTerragentApiError(
  value: unknown,
  code?: ApiErrorCode,
): value is TerragentApiError {
  if (!hasBrand(value, API_ERROR_BRAND)) return false;
  return code === undefined || (value as TerragentApiError).code === code;
}

type ApiErrorClass = new (message: string, init: ApiErrorInit) => TerragentApiError;

const CLASS_BY_CODE: Partial<Record<ApiErrorCode, ApiErrorClass>> = {
  UNAUTHENTICATED: TerragentAuthenticationError,
  INSUFFICIENT_SCOPE: TerragentInsufficientScopeError,
  VALIDATION_FAILED: TerragentValidationError,
  RATE_LIMITED: TerragentRateLimitError,
  IDEMPOTENCY_KEY_REUSED: TerragentIdempotencyKeyReusedError,
  NOT_FOUND: TerragentNotFoundError,
  PLAN_LIMIT_REACHED: TerragentPlanLimitError,
};

/** @internal Build the most specific error class for an API error. */
export function createApiError(message: string, init: ApiErrorInit): TerragentApiError {
  const ErrorClass = CLASS_BY_CODE[init.code] ?? TerragentApiError;
  return new ErrorClass(message, init);
}
