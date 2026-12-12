import { apiKeyPrefix, assertApiKey, createRedactor } from "./api-key";
import {
  createApiError,
  TerragentAbortError,
  TerragentConnectionError,
  TerragentInputError,
  TerragentTimeoutError,
  type ApiErrorCode,
  type TerragentApiError,
} from "./errors";
import { ERROR_CODES, type ErrorDetail } from "./types";

/**
 * HTTP transport: authentication, timeouts, retries, error mapping and
 * redaction. Everything the SDK sends goes through `Transport.request`.
 */

/**
 * A `fetch` implementation. The global `fetch` of Node 20+, Cloudflare
 * Workers, Deno, Bun and browsers all fit.
 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Options accepted by every method that sends a request. */
export interface RequestOptions {
  /** Abort the call. The promise then rejects with `TerragentAbortError`. */
  signal?: AbortSignal;
  /** Timeout of each attempt in milliseconds. Defaults to the client's `timeoutMs`. */
  timeoutMs?: number;
}

/** @internal */
export interface TransportConfig {
  apiKey: unknown;
  baseUrl: unknown;
  fetch: unknown;
  timeoutMs: unknown;
  maxRetries: unknown;
}

/** @internal */
export interface RequestSpec {
  method: "GET" | "POST";
  /** Absolute API path, for example `/v1/actions`. */
  path: string;
  query?: Record<string, string | undefined>;
  body?: object;
  /** False for the public endpoints, which are sent without the API key. */
  auth: boolean;
  options?: RequestOptions | undefined;
  /** Returns false when a success body does not have the expected shape. */
  check?: (body: Record<string, unknown>) => boolean;
}

export const DEFAULT_BASE_URL = "https://terragent.tech";
export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_RETRIES = 2;

const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 8_000;
/** A longer `Retry-After` than this is returned to the caller instead of slept on. */
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_RETRIES_LIMIT = 10;
const RAW_BODY_PREVIEW_CHARS = 300;
const LOCAL_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Blueprint §7.4, "retry rules for safe operations only".
 *
 * A request is repeated automatically only if repeating it cannot create a
 * second effect: every `GET`, and `POST /v1/actions`, which the API
 * de-duplicates by idempotency key. Nothing else is ever retried.
 *
 * @internal
 */
export function isRetryableRequest(method: string, path: string): boolean {
  return method === "GET" || (method === "POST" && path === "/v1/actions");
}

/** Statuses worth repeating a safe request for: rate limiting and server errors. */
function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Exponential backoff with jitter: 50% to 100% of 0.5s, 1s, 2s, 4s, 8s. */
function backoffDelayMs(retriesSoFar: number): number {
  const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** retriesSoFar);
  return ceiling / 2 + Math.random() * (ceiling / 2);
}

/** `Retry-After` as seconds: either delta-seconds or an HTTP date. */
function parseRetryAfterSeconds(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^[0-9]+(\.[0-9]+)?$/.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

/** Wait, or reject with TerragentAbortError as soon as the caller aborts. @internal */
export function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TerragentAbortError());
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new TerragentAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TerragentInputError(`baseUrl must be a URL such as ${DEFAULT_BASE_URL}.`);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TerragentInputError(`baseUrl must be an absolute URL such as ${DEFAULT_BASE_URL}.`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new TerragentInputError("baseUrl must not contain a user name or password.");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new TerragentInputError("baseUrl must not contain a query string or fragment.");
  }
  const isLocal = LOCAL_HOSTNAMES.includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new TerragentInputError(
      "baseUrl must use https, so the API key is never sent in clear text. Plain http is accepted for localhost only.",
    );
  }
  // Accept "https://host", "https://host/" and "https://host/v1".
  return url.origin + url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
}

function assertTimeoutMs(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new TerragentInputError(`${field} must be a positive number of milliseconds.`);
  }
  return value;
}

/**
 * Copy the safe parts of whatever `fetch` threw. The original object is not
 * kept: an error from a custom `fetch` could carry the request headers.
 */
function sanitizeCause(error: unknown, redact: (text: string) => string, depth = 0): Error {
  if (typeof error === "string") return new Error(redact(error));
  if (typeof error !== "object" || error === null) return new Error("Unknown error");
  const source = error as {
    name?: unknown;
    message?: unknown;
    stack?: unknown;
    code?: unknown;
    cause?: unknown;
  };
  const clean = new Error(
    typeof source.message === "string" ? redact(source.message) : "Unknown error",
  );
  if (typeof source.name === "string") clean.name = redact(source.name);
  clean.stack =
    typeof source.stack === "string" ? redact(source.stack) : `${clean.name}: ${clean.message}`;
  if (typeof source.code === "string")
    (clean as Error & { code?: string }).code = redact(source.code);
  if (source.cause !== undefined && depth < 3) {
    clean.cause = sanitizeCause(source.cause, redact, depth + 1);
  }
  return clean;
}

/** "fetch failed (connect ECONNREFUSED 127.0.0.1:8787)" */
function describeCause(cause: Error): string {
  const inner = cause.cause instanceof Error ? cause.cause.message : "";
  return inner !== "" && inner !== cause.message ? `${cause.message} (${inner})` : cause.message;
}

interface Exchange {
  status: number;
  headers: Headers;
  text: string;
  redirected: boolean;
}

/** @internal */
export class Transport {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  /** Non-secret identifier of the API key. */
  readonly keyPrefix: string;

  // The key itself is held only inside these closures, never as a property.
  readonly #authorization: () => string;
  readonly #redact: (text: string) => string;
  readonly #fetch: FetchLike;

  constructor(config: TransportConfig) {
    const apiKey = assertApiKey(config.apiKey);
    this.keyPrefix = apiKeyPrefix(apiKey);
    this.#authorization = () => `Bearer ${apiKey}`;
    this.#redact = createRedactor(apiKey);

    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.timeoutMs = assertTimeoutMs(config.timeoutMs, "timeoutMs");

    const maxRetries = config.maxRetries;
    if (
      typeof maxRetries !== "number" ||
      !Number.isInteger(maxRetries) ||
      maxRetries < 0 ||
      maxRetries > MAX_RETRIES_LIMIT
    ) {
      throw new TerragentInputError(
        `maxRetries must be an integer from 0 to ${MAX_RETRIES_LIMIT}.`,
      );
    }
    this.maxRetries = maxRetries;

    const customFetch = config.fetch;
    if (customFetch !== undefined && typeof customFetch !== "function") {
      throw new TerragentInputError(
        "fetch must be a function with the same signature as the global fetch.",
      );
    }
    if (customFetch === undefined && typeof globalThis.fetch !== "function") {
      throw new TerragentInputError(
        "This runtime has no global fetch. Pass one: new Terragent({ apiKey, fetch }).",
      );
    }
    // Always called as a plain function: a fetch invoked as a method of another
    // object throws "Illegal invocation" in browsers and Cloudflare Workers.
    this.#fetch =
      customFetch !== undefined
        ? (input, init) => (customFetch as FetchLike)(input, init)
        : (input, init) => globalThis.fetch(input, init);
  }

  /** Send a request and return the parsed JSON object of a 2xx response. */
  async request<T>(spec: RequestSpec): Promise<T> {
    const { method, path } = spec;
    const signal = spec.options?.signal;
    const timeoutMs =
      spec.options?.timeoutMs === undefined
        ? this.timeoutMs
        : assertTimeoutMs(spec.options.timeoutMs, "timeoutMs");
    const maxRetries = isRetryableRequest(method, path) ? this.maxRetries : 0;

    const url = this.#url(path, spec.query);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (spec.auth) headers.Authorization = this.#authorization();
    let body: string | undefined;
    if (spec.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(spec.body);
    }

    for (let retries = 0; ; retries++) {
      let exchange: Exchange;
      try {
        exchange = await this.#exchange(method, path, url, headers, body, timeoutMs, signal);
      } catch (error) {
        // Network failures and timeouts: repeat only what is safe to repeat.
        if (error instanceof TerragentConnectionError && retries < maxRetries) {
          await sleep(backoffDelayMs(retries), signal);
          continue;
        }
        throw error;
      }

      if (exchange.status >= 200 && exchange.status < 300 && !exchange.redirected) {
        const parsed = parseJson(exchange.text);
        if (!isRecord(parsed) || (spec.check !== undefined && !spec.check(parsed))) {
          throw this.#unexpectedBody(method, path, exchange, parsed === undefined);
        }
        return parsed as T;
      }

      const apiError = this.#apiError(method, path, exchange);
      if (isTransientStatus(exchange.status) && retries < maxRetries) {
        const retryAfterMs =
          apiError.retryAfterSeconds === null ? null : apiError.retryAfterSeconds * 1000;
        // Do not hold the caller for longer than a minute: hand the error back
        // with retryAfterSeconds so the caller can schedule the retry itself.
        if (retryAfterMs !== null && retryAfterMs > MAX_RETRY_AFTER_MS) throw apiError;
        await sleep(Math.max(retryAfterMs ?? 0, backoffDelayMs(retries)), signal);
        continue;
      }
      throw apiError;
    }
  }

  #url(path: string, query: Record<string, string | undefined> | undefined): string {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) params.set(name, value);
    }
    const search = params.toString();
    return `${this.baseUrl}${path}${search === "" ? "" : `?${search}`}`;
  }

  /** One attempt: send the request and read the whole body, within the timeout. */
  async #exchange(
    method: string,
    path: string,
    url: string,
    headers: Record<string, string>,
    body: string | undefined,
    timeoutMs: number,
    signal: AbortSignal | undefined,
  ): Promise<Exchange> {
    if (signal?.aborted) throw new TerragentAbortError();

    const controller = new AbortController();
    let timedOut = false;
    const interrupted = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener("abort", () => reject(new Error("interrupted")), {
        once: true,
      });
    });
    interrupted.catch(() => undefined);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onCallerAbort = (): void => controller.abort();
    signal?.addEventListener("abort", onCallerAbort, { once: true });

    try {
      const exchange = (async (): Promise<Exchange> => {
        const response = await this.#fetch(url, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
          signal: controller.signal,
          // Never follow a redirect: the API key must not travel to another address.
          redirect: "manual",
        });
        const redirected =
          response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400);
        const text = redirected ? "" : await response.text();
        return { status: response.status, headers: response.headers, text, redirected };
      })();
      exchange.catch(() => undefined);
      // Racing makes the timeout hold even if a custom fetch ignores the signal.
      return await Promise.race([exchange, interrupted]);
    } catch (error) {
      if (timedOut) {
        throw new TerragentTimeoutError(
          `No response from the Terragent API within ${timeoutMs} ms (${method} ${path}).` +
            this.#notRetriedNote(method, path),
          { method, path, timeoutMs },
        );
      }
      if (signal?.aborted) throw new TerragentAbortError();
      const cause = sanitizeCause(error, this.#redact);
      throw new TerragentConnectionError(
        `Could not reach the Terragent API (${method} ${path}): ${describeCause(cause)}.` +
          this.#notRetriedNote(method, path),
        { method, path, cause },
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
    }
  }

  #notRetriedNote(method: string, path: string): string {
    return isRetryableRequest(method, path)
      ? ""
      : " This request is not idempotent, so it was not retried; it may or may not have been processed.";
  }

  #requestId(exchange: Exchange, fromBody: unknown): string | null {
    const candidate =
      typeof fromBody === "string" && fromBody !== ""
        ? fromBody
        : (exchange.headers.get("x-request-id") ?? exchange.headers.get("cf-ray"));
    return candidate === null || candidate === "" ? null : this.#redact(candidate);
  }

  /** Turn a non-2xx response into the most specific error, whatever its body is. */
  #apiError(method: string, path: string, exchange: Exchange): TerragentApiError {
    const { status, headers } = exchange;
    const redact = this.#redact;
    const parsed = parseJson(exchange.text);
    const envelope = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : null;

    const serverCode = typeof envelope?.code === "string" ? redact(envelope.code) : null;
    let code: ApiErrorCode = "UNKNOWN_ERROR";
    if (serverCode !== null) {
      if ((ERROR_CODES as readonly string[]).includes(serverCode))
        code = serverCode as ApiErrorCode;
    } else if (status === 401) {
      // No usable body (for example an HTML page from a gateway): go by status
      // where the contract maps that status to exactly one API-key error.
      code = "UNAUTHENTICATED";
    } else if (status === 404) {
      code = "NOT_FOUND";
    } else if (status === 429) {
      code = "RATE_LIMITED";
    }

    const details: ErrorDetail[] = [];
    if (Array.isArray(envelope?.details)) {
      for (const entry of envelope.details) {
        if (
          isRecord(entry) &&
          typeof entry.path === "string" &&
          typeof entry.message === "string"
        ) {
          details.push({ path: redact(entry.path), message: redact(entry.message) });
        }
      }
    }

    const isEnvelope = envelope !== null && serverCode !== null;
    let message: string;
    if (typeof envelope?.message === "string" && envelope.message !== "") {
      message = redact(envelope.message);
    } else if (exchange.redirected) {
      const location = headers.get("location");
      message =
        `The Terragent API answered ${method} ${path} with a redirect` +
        (status > 0 ? ` (HTTP ${status})` : "") +
        (location !== null && location !== "" ? ` to ${redact(location)}` : "") +
        ". The SDK never follows redirects, so the API key is not sent to another address. Set baseUrl to the final address.";
    } else {
      const contentType = headers.get("content-type");
      message =
        `The Terragent API answered ${method} ${path} with HTTP ${status}` +
        (isEnvelope
          ? " and no error message."
          : ` and a body that is not a Terragent error${contentType !== null && contentType !== "" ? ` (${redact(contentType)})` : ""}.`);
    }

    return createApiError(message, {
      status,
      code,
      serverCode,
      requestId: this.#requestId(exchange, envelope?.requestId),
      details,
      retryable:
        typeof envelope?.retryable === "boolean" ? envelope.retryable : isTransientStatus(status),
      retryAfterSeconds: parseRetryAfterSeconds(headers.get("retry-after")),
      method,
      path,
      rawBody:
        isEnvelope || exchange.text === ""
          ? null
          : redact(exchange.text.slice(0, RAW_BODY_PREVIEW_CHARS)),
    });
  }

  /** A 2xx response whose body is not the JSON object the contract promises. */
  #unexpectedBody(
    method: string,
    path: string,
    exchange: Exchange,
    notJson: boolean,
  ): TerragentApiError {
    return createApiError(
      `The Terragent API answered ${method} ${path} with HTTP ${exchange.status}, but the body was ` +
        (notJson ? "not valid JSON." : "not the JSON object this SDK version expects."),
      {
        status: exchange.status,
        code: "UNKNOWN_ERROR",
        serverCode: null,
        requestId: this.#requestId(exchange, undefined),
        details: [],
        retryable: false,
        retryAfterSeconds: null,
        method,
        path,
        rawBody:
          exchange.text === ""
            ? null
            : this.#redact(exchange.text.slice(0, RAW_BODY_PREVIEW_CHARS)),
      },
    );
  }
}
