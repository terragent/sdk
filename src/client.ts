import { isTerragentError, TerragentError, TerragentInputError } from "./errors";
import {
  assertId,
  assertIdempotencyKey,
  buildCreateActionBody,
  generateIdempotencyKey,
} from "./proposals";
import {
  DEFAULT_BASE_URL,
  DEFAULT_MAX_RETRIES,
  DEFAULT_TIMEOUT_MS,
  sleep,
  Transport,
  type FetchLike,
  type RequestOptions,
} from "./transport";
import {
  ACTION_STATUSES,
  TERMINAL_ACTION_STATUSES,
  type Action,
  type ActionDetail,
  type ActionProposal,
  type ActionStatus,
  type Agent,
  type CreateActionResponse,
  type HealthResponse,
  type ItemList,
  type ListActionsParams,
  type MetaResponse,
  type Page,
  type ProposeActionResult,
  type RegisterAgentInput,
  type RegisterAgentRequestBody,
} from "./types";
import { SDK_VERSION } from "./version";

/** Options of `new Terragent(...)`. */
export interface TerragentOptions {
  /**
   * Developer API key (`tg_test_…`) created in the Terragent developer
   * dashboard. It is sent only as `Authorization: Bearer` to `baseUrl`, and
   * never appears in errors, `toString()` or `console.log` output.
   *
   * This is the only credential the SDK takes. It never asks for, accepts or
   * handles a private key or a seed phrase.
   */
  apiKey: string;
  /** Defaults to `https://terragent.tech`. Must be https (http for localhost only). */
  baseUrl?: string;
  /** A `fetch` to use instead of the global one. */
  fetch?: FetchLike;
  /** Timeout of each attempt in milliseconds. Defaults to 20 000. */
  timeoutMs?: number;
  /**
   * How many times a safe request is repeated after a network failure, a
   * timeout, HTTP 429 or HTTP 5xx. Defaults to 2. Only `GET` requests and
   * `actions.propose` are ever repeated.
   */
  maxRetries?: number;
}

/** Options of `client.actions.propose`. */
export interface ProposeOptions extends RequestOptions {
  /**
   * Makes the proposal safe to repeat: the API creates one action per key and
   * returns the first result again when it sees the key a second time. 8 to
   * 128 characters from letters, digits, dot, underscore, colon and hyphen.
   * When omitted, the SDK generates one and returns it with the result.
   */
  idempotencyKey?: string;
}

/** Options of `client.actions.waitFor`. */
export interface WaitForOptions {
  /**
   * Stop early when the action reaches this status, one of these statuses, or
   * when this predicate returns true. Waiting always stops at a terminal
   * status, whatever `until` says.
   */
  until?: ActionStatus | readonly ActionStatus[] | ((action: ActionDetail) => boolean);
  /** Give up after this long, in milliseconds. Defaults to 60 000. */
  timeoutMs?: number;
  /** Time between polls, in milliseconds. Defaults to 2 000; at least 100. */
  pollIntervalMs?: number;
  /** Abort the wait. The promise then rejects with `TerragentAbortError`. */
  signal?: AbortSignal;
}

type InProgressStatus = Exclude<
  ActionStatus,
  (typeof TERMINAL_ACTION_STATUSES)[number] | "AWAITING_APPROVAL"
>;

interface WaitForStop<Outcome extends string, Status extends ActionStatus> {
  outcome: Outcome;
  /** The action as it was last read. */
  action: ActionDetail & { status: Status };
}

/**
 * Result of `client.actions.waitFor`. Branch on `outcome`:
 *
 * - `"blocked"`: the mandate or the risk rules refused the action. Final.
 * - `"awaiting_approval"`: the user has to approve it in the Terragent app
 *   (returned only when `until` asked to stop there).
 * - `"confirmed"`: the user signed and the transaction is confirmed on chain.
 * - `"failed"`: the transaction failed, or did not match what was approved.
 * - `"rejected"`, `"expired"`, `"cancelled"`, `"revoked"`: the action ended
 *   without a confirmed transaction.
 * - `"in_progress"`: `until` matched while the action is still moving.
 * - `"timed_out"`: `timeoutMs` elapsed first. `action` is the last state read.
 */
export type WaitForResult =
  | WaitForStop<"blocked", "BLOCKED">
  | WaitForStop<"awaiting_approval", "AWAITING_APPROVAL">
  | WaitForStop<"confirmed", "CONFIRMED">
  | WaitForStop<"failed", "FAILED">
  | WaitForStop<"rejected", "REJECTED">
  | WaitForStop<"expired", "EXPIRED">
  | WaitForStop<"cancelled", "CANCELLED">
  | WaitForStop<"revoked", "REVOKED">
  | WaitForStop<"in_progress", InProgressStatus>
  | { outcome: "timed_out"; action: ActionDetail };

type StoppedResult = Exclude<WaitForResult, { outcome: "timed_out" }>;

/** The outcome a status maps to, derived from WaitForResult so the two cannot disagree. */
type OutcomeFor<Status extends ActionStatus> = StoppedResult extends infer Result
  ? Result extends { outcome: infer Outcome; action: { status: infer Covered } }
    ? Status extends Covered
      ? Outcome
      : never
    : never
  : never;

const OUTCOME_BY_STATUS: { readonly [Status in ActionStatus]: OutcomeFor<Status> } = {
  DRAFT: "in_progress",
  PROPOSED: "in_progress",
  VALIDATING: "in_progress",
  SIMULATING: "in_progress",
  AWAITING_APPROVAL: "awaiting_approval",
  APPROVED: "in_progress",
  READY_TO_SIGN: "in_progress",
  SIGNING: "in_progress",
  SUBMITTED: "in_progress",
  PENDING_CONFIRMATION: "in_progress",
  BLOCKED: "blocked",
  CONFIRMED: "confirmed",
  FAILED: "failed",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
  REJECTED: "rejected",
  REVOKED: "revoked",
};

const DEFAULT_WAIT_TIMEOUT_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const MIN_POLL_INTERVAL_MS = 100;

/** True for a status an action never leaves. */
export function isTerminalStatus(status: ActionStatus): boolean {
  return (TERMINAL_ACTION_STATUSES as readonly string[]).includes(status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasItems(body: Record<string, unknown>): boolean {
  return Array.isArray(body.items);
}

function isActionLike(value: unknown): boolean {
  return isRecord(value) && typeof value.id === "string" && typeof value.status === "string";
}

function assertOptions(value: unknown, what: string): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new TerragentInputError(`${what} must be an object.`);
  return value;
}

/**
 * Agents: `client.agents`.
 *
 * Registering an agent gives it an identity and nothing else. It has no
 * authority until the user creates and confirms a mandate for it in the
 * Terragent app; the SDK cannot create, confirm or change a mandate.
 */
export class AgentsResource {
  readonly #transport: Transport;

  /** @internal */
  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /**
   * Register an external agent for one of the user's wallets.
   * `POST /v1/agents`, scope `agents:write`.
   *
   * The agent is always registered as `EXTERNAL`. This call is not idempotent
   * and is never retried automatically: after a network failure, check
   * `list()` before registering again.
   */
  async register(input: RegisterAgentInput, options?: RequestOptions): Promise<Agent> {
    if (!isRecord(input))
      throw new TerragentInputError("register needs an object: { name, walletId }.");
    const unknown = Object.keys(input).filter(
      (key) => !["name", "description", "walletId"].includes(key),
    );
    if (unknown.length > 0) {
      throw new TerragentInputError(
        `Unknown agent field${unknown.length > 1 ? "s" : ""}: ${unknown.map((key) => JSON.stringify(key.slice(0, 40))).join(", ")}. ` +
          "Allowed fields: name, description, walletId. An agent registered with an API key is always EXTERNAL.",
      );
    }
    if (typeof input.name !== "string" || input.name.trim().length < 2) {
      throw new TerragentInputError("name must be a string of 2 to 60 characters.");
    }
    if (typeof input.walletId !== "string" || input.walletId === "") {
      throw new TerragentInputError("walletId must be the id of one of the user's wallets.");
    }
    if (input.description !== undefined && typeof input.description !== "string") {
      throw new TerragentInputError("description must be a string when it is given.");
    }
    const body: RegisterAgentRequestBody = {
      name: input.name,
      ...(input.description !== undefined ? { description: input.description } : {}),
      agentType: "EXTERNAL",
      walletId: input.walletId,
    };
    return this.#transport.request<Agent>({
      method: "POST",
      path: "/v1/agents",
      body,
      auth: true,
      options,
      check: (agent) => typeof agent.id === "string",
    });
  }

  /** The agents of this API key's project. `GET /v1/agents`, scope `agents:read`. */
  async list(options?: RequestOptions): Promise<ItemList<Agent>> {
    return this.#transport.request<ItemList<Agent>>({
      method: "GET",
      path: "/v1/agents",
      auth: true,
      options,
      check: hasItems,
    });
  }

  /** One agent. `GET /v1/agents/:id`, scope `agents:read`. */
  async get(id: string, options?: RequestOptions): Promise<Agent> {
    return this.#transport.request<Agent>({
      method: "GET",
      path: `/v1/agents/${assertId(id, "id")}`,
      auth: true,
      options,
      check: (agent) => typeof agent.id === "string",
    });
  }
}

/**
 * Actions: `client.actions`.
 *
 * The SDK can **propose** an action and read what happened to it. It cannot
 * approve an action, sign a transaction or submit one: the user approves in
 * the Terragent app and signs in their own wallet.
 */
export class ActionsResource {
  readonly #transport: Transport;

  /** @internal */
  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /**
   * Propose a financial action. `POST /v1/actions`, scope `actions:write`.
   *
   * A proposal is a request, not a transaction. Terragent evaluates it against
   * the user's mandate and its risk rules; `action.status` says where it
   * stands, for example `BLOCKED`, `AWAITING_APPROVAL` or `READY_TO_SIGN`. A
   * proposal the mandate refuses is returned as a `BLOCKED` action, not thrown
   * as an error. Follow it with `waitFor` or `get`.
   *
   * Proposals are idempotent by key, so this call is retried automatically on
   * network failures, HTTP 429 and HTTP 5xx, always with the same key. If you
   * pass no key the SDK generates one; it is returned as `idempotencyKey`, and
   * set on any error thrown after the request was started, so the proposal can
   * be repeated safely.
   */
  async propose(proposal: ActionProposal, options?: ProposeOptions): Promise<ProposeActionResult> {
    const given = assertOptions(options, "options").idempotencyKey;
    const idempotencyKey =
      given === undefined ? generateIdempotencyKey() : assertIdempotencyKey(given);
    const body = buildCreateActionBody(proposal, idempotencyKey);
    try {
      const response = await this.#transport.request<CreateActionResponse>({
        method: "POST",
        path: "/v1/actions",
        body,
        auth: true,
        options,
        check: (created) => isActionLike(created.action),
      });
      return {
        action: response.action,
        idempotentReplay: response.idempotentReplay === true,
        idempotencyKey,
      };
    } catch (error) {
      if (isTerragentError(error)) error.idempotencyKey = idempotencyKey;
      throw error;
    }
  }

  /**
   * One action with its policy evaluations, risk assessments, simulations,
   * approval and execution. `GET /v1/actions/:id`, scope `actions:read`.
   */
  async get(id: string, options?: RequestOptions): Promise<ActionDetail> {
    return this.#transport.request<ActionDetail>({
      method: "GET",
      path: `/v1/actions/${assertId(id, "id")}`,
      auth: true,
      options,
      check: isActionLike,
    });
  }

  /**
   * One page of actions, newest first. `GET /v1/actions`, scope `actions:read`.
   * Pass `nextCursor` back as `cursor` for the next page, or use `iterate`.
   */
  async list(params?: ListActionsParams, options?: RequestOptions): Promise<Page<Action>> {
    const { agentId, status, limit, cursor } = assertOptions(params, "params");
    if (agentId !== undefined && (typeof agentId !== "string" || agentId === "")) {
      throw new TerragentInputError("agentId must be a non-empty string.");
    }
    if (status !== undefined && !(ACTION_STATUSES as readonly unknown[]).includes(status)) {
      throw new TerragentInputError(`status must be one of: ${ACTION_STATUSES.join(", ")}.`);
    }
    if (
      limit !== undefined &&
      (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100)
    ) {
      throw new TerragentInputError("limit must be an integer from 1 to 100.");
    }
    if (cursor !== undefined && (typeof cursor !== "string" || cursor === "")) {
      throw new TerragentInputError("cursor must be the nextCursor string of the previous page.");
    }
    return this.#transport.request<Page<Action>>({
      method: "GET",
      path: "/v1/actions",
      query: {
        agentId,
        status: status as string | undefined,
        limit: limit === undefined ? undefined : String(limit),
        cursor,
      },
      auth: true,
      options,
      check: hasItems,
    });
  }

  /**
   * Every action matching the filters, following `nextCursor` page by page.
   *
   * ```ts
   * for await (const action of client.actions.iterate({ agentId })) { ... }
   * ```
   *
   * `limit` is the page size, not a cap on the total.
   */
  async *iterate(
    params?: ListActionsParams,
    options?: RequestOptions,
  ): AsyncGenerator<Action, void, undefined> {
    let cursor = params?.cursor;
    const seen = new Set<string>();
    for (;;) {
      const page = await this.list({ ...params, cursor }, options);
      yield* page.items;
      if (typeof page.nextCursor !== "string" || page.nextCursor === "") return;
      if (seen.has(page.nextCursor)) {
        throw new TerragentError(
          "The Terragent API returned the same cursor twice. Stopped, because following it would never end.",
        );
      }
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    }
  }

  /**
   * Poll an action until it reaches a terminal status, until `until` matches,
   * or until `timeoutMs` elapses.
   *
   * This only reads. Nothing the SDK does can move an action forward: approval
   * and signing happen in the user's Terragent app and wallet, so an action
   * can wait for as long as the user takes. A timeout is reported as
   * `{ outcome: "timed_out" }`, not thrown; API and network errors are thrown.
   * The deadline is checked between polls, so the call can overrun `timeoutMs`
   * by the duration of one request.
   *
   * ```ts
   * const result = await client.actions.waitFor(id, {
   *   until: ["AWAITING_APPROVAL", "READY_TO_SIGN"],
   * });
   * if (result.outcome === "blocked") { ... }
   * ```
   */
  async waitFor(id: string, options?: WaitForOptions): Promise<WaitForResult> {
    assertId(id, "id");
    const { until, signal } = options ?? {};
    const timeoutMs = options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
    const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new TerragentInputError("timeoutMs must be a non-negative number of milliseconds.");
    }
    if (
      typeof pollIntervalMs !== "number" ||
      !Number.isFinite(pollIntervalMs) ||
      pollIntervalMs < MIN_POLL_INTERVAL_MS
    ) {
      throw new TerragentInputError(
        `pollIntervalMs must be at least ${MIN_POLL_INTERVAL_MS} milliseconds.`,
      );
    }
    let matches: (action: ActionDetail) => boolean;
    if (until === undefined) {
      matches = () => false;
    } else if (typeof until === "function") {
      matches = until;
    } else {
      const wanted: readonly unknown[] = typeof until === "string" ? [until] : until;
      if (
        !Array.isArray(wanted) ||
        wanted.some((status) => !(ACTION_STATUSES as readonly unknown[]).includes(status))
      ) {
        throw new TerragentInputError(
          `until must be a status, a list of statuses or a function. Statuses: ${ACTION_STATUSES.join(", ")}.`,
        );
      }
      matches = (action) => wanted.includes(action.status);
    }

    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const action = await this.get(id, signal === undefined ? undefined : { signal });
      if (isTerminalStatus(action.status) || matches(action)) {
        // A status this SDK version does not know is reported as still moving.
        const outcome =
          (OUTCOME_BY_STATUS as Record<string, StoppedResult["outcome"] | undefined>)[
            action.status
          ] ?? "in_progress";
        return { outcome, action } as WaitForResult;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { outcome: "timed_out", action };
      await sleep(Math.min(pollIntervalMs, remaining), signal);
    }
  }
}

const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/**
 * Client for the Terragent developer API.
 *
 * ```ts
 * const client = new Terragent({ apiKey: process.env.TERRAGENT_API_KEY });
 * ```
 *
 * What it does: registers an agent and **proposes** financial actions for it,
 * then reads what happened to them.
 *
 * What it deliberately cannot do:
 * - It never asks for, accepts or handles private keys or seed phrases.
 * - It cannot create, confirm or change a mandate.
 * - It cannot approve an action.
 * - It cannot sign or submit a transaction.
 *
 * Those happen in the user's Terragent app and wallet. The four steps are
 * separate: an agent **proposes**; the user **approves** (or the action is
 * pre-authorised by a mandate the user confirmed); the user's wallet **signs**;
 * the network **executes**, and Terragent checks the result against what was
 * approved.
 */
export class Terragent {
  /** Version of this SDK. */
  static readonly VERSION: string = SDK_VERSION;

  /** Register and read agents. */
  readonly agents: AgentsResource;
  /** Propose and read actions. */
  readonly actions: ActionsResource;

  readonly #transport: Transport;

  constructor(options: TerragentOptions) {
    if (!isRecord(options)) {
      throw new TerragentInputError("new Terragent() needs an options object: { apiKey }.");
    }
    this.#transport = new Transport({
      apiKey: options.apiKey,
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
    });
    this.agents = new AgentsResource(this.#transport);
    this.actions = new ActionsResource(this.#transport);
  }

  /** The API address requests are sent to. */
  get baseUrl(): string {
    return this.#transport.baseUrl;
  }

  /**
   * The non-secret identifier of the API key, for example `tg_test_AbCdEfGhIj`.
   * It matches the prefix shown in the developer dashboard.
   */
  get apiKeyPrefix(): string {
    return this.#transport.keyPrefix;
  }

  /** Service health. `GET /v1/health`; public, sent without the API key. */
  async health(options?: RequestOptions): Promise<HealthResponse> {
    return this.#transport.request<HealthResponse>({
      method: "GET",
      path: "/v1/health",
      auth: false,
      options,
      check: (health) => typeof health.status === "string",
    });
  }

  /**
   * What this deployment supports: chains, assets (with their decimals),
   * action types and timeouts. `GET /v1/meta`; public, sent without the API key.
   */
  async meta(options?: RequestOptions): Promise<MetaResponse> {
    return this.#transport.request<MetaResponse>({
      method: "GET",
      path: "/v1/meta",
      auth: false,
      options,
      check: (meta) => Array.isArray(meta.chains) && Array.isArray(meta.assets),
    });
  }

  /** A description with the API key redacted. */
  toString(): string {
    return `Terragent(baseUrl=${this.baseUrl}, apiKey=${this.apiKeyPrefix}_[redacted])`;
  }

  /** What `JSON.stringify(client)` produces: the API key is redacted. */
  toJSON(): Record<string, unknown> {
    return {
      baseUrl: this.baseUrl,
      apiKey: `${this.apiKeyPrefix}_[redacted]`,
      timeoutMs: this.#transport.timeoutMs,
      maxRetries: this.#transport.maxRetries,
    };
  }

  /** What `console.log(client)` prints in Node, Bun and Deno: the API key is redacted. */
  [INSPECT](): string {
    return this.toString();
  }
}
