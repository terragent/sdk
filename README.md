# @terragent/sdk

The official TypeScript SDK for [Terragent](https://terragent.tech), a financial control plane for AI agents.

Your agent uses the SDK to register itself and to **propose** financial actions. Terragent checks every proposal against a mandate the wallet owner has set, and the owner approves and signs in their own wallet. The agent never holds keys and never moves funds by itself.

> **Live on mainnet.** Terragent runs on eleven EVM mainnets (Ethereum, Base, BNB Smart Chain, Arbitrum One, Polygon PoS, OP Mainnet, Avalanche C-Chain, Unichain, World Chain, Ink and Soneium), and their test networks stay available for testing. Proposals on a mainnet can lead to real funds moving once the owner approves and signs, and blockchain transactions cannot be reversed. The API and this SDK may change before 1.0. See [Status](#status).

## Get started in five minutes

You need a crypto wallet you already use, and Node 20 or later. Nothing to host, nothing to deploy.

**In the Terragent app** ([terragent.tech/app](https://terragent.tech/app/))

1. Sign in with your wallet, Google or GitHub.
2. Open **Wallets** and link the wallet your agent will work for.
3. Open **Developer**, create a project, then create an API key with the scopes `agents:read`, `agents:write`, `actions:read` and `actions:write`. Copy the key: it is shown once. The **Get started** part of the same page shows a code sample with your wallet id already filled in: copy that id too.

**On your computer**

4. In an empty folder:

   ```sh
   npm install @terragent/sdk
   curl -O https://raw.githubusercontent.com/terragent/sdk/main/examples/quickstart.mjs
   TERRAGENT_API_KEY=your-key TERRAGENT_WALLET_ID=your-wallet-id node quickstart.mjs
   ```

   It checks the connection, lists the networks you can use, registers your first agent and prints its id.

**Back in the app**

5. Open **Agents**, choose the new agent and confirm a mandate for it: the assets, amounts and addresses it may use, and until when. Until you do, the agent has no authority.
6. Propose an action from your code (see [Quick start](#quick-start)). It appears under **Approvals**, where you see the exact transaction and every check. Approve it, then sign it in your own wallet.

The Free plan covers 1 agent, 50 actions a month and 1 API key, so you can try all of this without paying. Start on a test network such as Base Sepolia before you use a mainnet.

## What the SDK does, and what it cannot do

The SDK can:

- register an agent and read the agents of your project;
- propose an action for an agent;
- read actions and wait for their outcome;
- read what the deployment supports (chains, assets, timeouts);
- convert amounts exactly between decimal strings and base units.

The SDK deliberately cannot:

- **ask for, accept or handle a private key or a seed phrase.** The only credential it takes is a developer API key. If a value that looks like a private key or a seed phrase is passed as the API key, the SDK refuses it and sends nothing;
- **create, confirm or change a mandate;**
- **approve an action;**
- **sign or submit a transaction.**

Mandates, approvals and signatures belong to the wallet owner, in their Terragent app and their wallet. An API key cannot reach the endpoints behind them, so no code built on this SDK can do them either.

Four separate steps take an action from an idea to the chain. The SDK takes part in the first one only.

| Step          | Who does it                                                                     | Where                      |
| ------------- | ------------------------------------------------------------------------------- | -------------------------- |
| **Proposal**  | Your agent                                                                      | `client.actions.propose()` |
| **Approval**  | The wallet owner, or the mandate they confirmed if it pre-authorises the action | Terragent app              |
| **Signing**   | The wallet owner                                                                | Their own wallet           |
| **Execution** | The network. Terragent then compares the transaction with what was approved     | The chain you proposed on  |

## Install

```sh
npm install @terragent/sdk
```

The package has no dependencies. It ships ES modules and CommonJS with type declarations, and runs on Node 20 or later, Cloudflare Workers, Deno, Bun and browsers. It uses only the global `fetch` and WebCrypto.

`@terragent/sdk` is published on npm under the Apache-2.0 licence; see [Status](#status).

## Before you start

The wallet owner does these in the Terragent app. The SDK cannot do them.

1. Sign in and link a wallet. Its id is shown in the code sample under **Developer**, **Get started**.
2. Create a developer project and an API key in it. The key is shown once. Give it the scopes your agent needs: `agents:read`, `agents:write`, `actions:read`, `actions:write`.
3. After your agent has registered (below), create and confirm a mandate for it. The mandate says which assets, amounts and destinations the agent may propose. Until a mandate is confirmed the agent has no authority.

## Quick start

```ts
import { Terragent, parseUnits, transferProposal } from "@terragent/sdk";

const client = new Terragent({ apiKey: process.env.TERRAGENT_API_KEY! });

// 1. Register the agent once and keep its id.
const agent = await client.agents.register({
  name: "Invoice bot",
  description: "Pays approved supplier invoices",
  walletId: process.env.TERRAGENT_WALLET_ID!,
});

// 2. The wallet owner now confirms a mandate for the agent in the Terragent
//    app. When they have, the agent carries the mandate's id.
const { currentMandateId } = await client.agents.get(agent.id);
if (currentMandateId === null) throw new Error("No confirmed mandate yet");

// 3. Propose a transfer. Amounts are exact: a decimal string becomes a bigint.
//    Pick the asset by chain id as well as symbol: 84532 is Base Sepolia, a test
//    network. Use a mainnet id such as 8453 (Base) only when you mean to move real funds.
const { assets } = await client.meta();
const usdc = assets.find((asset) => asset.chainId === 84532 && asset.symbol === "USDC")!;

const { action, idempotencyKey } = await client.actions.propose(
  transferProposal({
    agentId: agent.id,
    walletId: agent.walletId,
    mandateId: currentMandateId,
    chainId: usdc.chainId,
    assetId: usdc.assetId,
    amountBaseUnits: parseUnits("1.5", usdc.decimals),
    destination: process.env.SUPPLIER_ADDRESS!,
    description: "Invoice 42",
  }),
);
console.log(action.id, action.status, idempotencyKey);

// 4. See what the proposal needs. This only reads; nothing here approves or signs.
const result = await client.actions.waitFor(action.id, {
  until: ["AWAITING_APPROVAL", "READY_TO_SIGN"],
});
if (result.outcome === "blocked") {
  console.log("Refused by the mandate or the risk rules:", result.action.statusReason);
} else if (result.outcome === "awaiting_approval") {
  console.log("Waiting for the owner to approve it in the Terragent app");
}
```

Two scripts are in [`examples/`](https://github.com/terragent/sdk/tree/main/examples): `quickstart.mjs` registers your first agent, and `propose-transfer.ts` proposes a transfer, reading every identifier from the environment. A third, `webhook-handler.ts`, receives and verifies a [webhook](#webhooks).

## Swaps (test networks only)

From version 0.3.0.

A swap pays an exact amount of a network's native currency and receives a listed token. It runs on **test networks only**: that is a gate in Terragent's control code, not a setting, and `mainnetEnabled` does not lift it. On any other network a swap proposal is recorded and blocked (`SWAP_TESTNET_ONLY`). `client.meta().swap` lists the networks, the router and quoter contracts, and the pairs.

```ts
import { parseUnits, swapProposal } from "@terragent/sdk";

const { swap, assets } = await client.meta();
const venue = swap.venues.find((entry) => entry.chainId === 84532 && entry.executable)!;
const pair = venue.pairs[0]!;
const tokenOut = assets.find((asset) => asset.assetId === pair.assetOutId)!;

const { action } = await client.actions.propose(
  swapProposal({
    agentId: agent.id,
    walletId: agent.walletId,
    mandateId: currentMandateId,
    chainId: venue.chainId,
    assetInId: pair.assetInId, // the native currency
    amountInBaseUnits: parseUnits("0.001", 18),
    assetOutId: pair.assetOutId,
    minAmountOutBaseUnits: parseUnits("0.65", tokenOut.decimals),
    description: "Swap a little test ETH for test USDC",
  }),
);
```

What you send is an intent: what is paid, how much, what is received and the least you accept. You cannot send a router, a pool, a recipient, a deadline or calldata, and the SDK refuses a proposal that carries one. Terragent builds the transaction for its reviewed router, pays the output to the user's own wallet, and sets a deadline 20 minutes after the proposal (`swap.deadlineSeconds`).

The user's mandate must allow `SWAP`, list both assets and carry a swap rule with a maximum slippage. Terragent reads a quote from the venue's quoter contract when the swap is proposed and again before signing, and refuses a `minAmountOutBaseUnits` below `quote x (1 - maximum slippage)`; a quote that cannot be read blocks the swap. The SDK does not fetch a quote for you: choose the minimum from your own price source, then read `action.policyEvaluations[0].swap` to see the quote it was held to and the least it allowed. The mandate's limits apply to the asset paid.

A confirmed swap carries what the wallet received in `action.execution.swapAmountOutBaseUnits`. A minimum does not make a swap safe: it bounds the loss from price movement between the check and the trade, nothing more.

## Amounts

Token amounts cross the API as integers in the asset's smallest unit, written as decimal strings. In your code they are `bigint`. They are never JavaScript numbers, because floating point cannot represent decimal amounts exactly.

```ts
import { formatUnits, parseUnits } from "@terragent/sdk";

parseUnits("1.5", 6); // 1500000n
formatUnits(1500000n, 6); // "1.5"

parseUnits("0.0000001", 6); // throws: more decimal places than the asset has
parseUnits("1e6", 6); // throws: no exponents, signs or separators
```

Both functions are exact and never round. `amountBaseUnits` accepts a `bigint` or a base-unit integer string. A `number` does not compile, and is rejected at runtime with a `TerragentInputError` before anything is sent.

Take an asset's `decimals` from `client.meta()`. Amounts in responses (`action.intent.amountBaseUnits`) are base-unit strings; convert one with `BigInt(...)`.

## Action lifecycle

`propose` returns an action. Read `action.status` to see where it stands. An action only moves forward, and only Terragent, the wallet owner and the network move it.

| Status                 | Meaning                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `DRAFT`, `PROPOSED`    | Received, not yet evaluated.                                                          |
| `VALIDATING`           | Being checked against the mandate and the risk rules.                                 |
| `SIMULATING`           | Terragent built the transaction from your intent and is simulating it.                |
| `BLOCKED`              | Final. The mandate or the risk rules refused it.                                      |
| `AWAITING_APPROVAL`    | The owner has to approve it in the Terragent app.                                     |
| `APPROVED`             | The owner approved it. The checks run again before signing.                           |
| `READY_TO_SIGN`        | Approved, or pre-authorised by the mandate. The owner has to sign it in their wallet. |
| `SIGNING`              | The owner's wallet has been asked to sign.                                            |
| `SUBMITTED`            | The wallet sent the transaction and Terragent matched it with what was approved.      |
| `PENDING_CONFIRMATION` | Waiting for block confirmations.                                                      |
| `CONFIRMED`            | Final. The transaction is confirmed on chain.                                         |
| `FAILED`               | Final. The transaction failed, or did not match what was approved.                    |
| `REJECTED`             | Final. The owner rejected it.                                                         |
| `EXPIRED`              | Final. A waiting period ran out (see below).                                          |
| `CANCELLED`            | Final. It was cancelled, or the wallet prompt was declined.                           |
| `REVOKED`              | Final. The authority behind it was withdrawn while it waited.                         |

Things to know:

- **A blocked proposal is a result, not an error.** Nothing is thrown: the action's status becomes `BLOCKED`. `action.statusReason` gives a reason code when there is one, and `action.policyEvaluations` and `action.riskAssessments` list every check with a plain-language `detail`.
- **Waiting states expire.** `action.stateExpiresAt` says when the current one lapses. The periods are in `client.meta()` under `timeouts`.
- **`EXPIRED` after `SIGNING` is not proof that nothing was sent.** If the wallet was asked to sign and no result was reported in time, the transaction may or may not have been broadcast. Look at `action.execution` before proposing the same transfer again.
- **Every action needs the owner's wallet signature**, including one the mandate pre-authorises. Pre-authorisation skips the approval step, not the signature.
- `TERMINAL_ACTION_STATUSES` and `isTerminalStatus(status)` tell you which statuses are final.

### Waiting for an outcome

`waitFor` polls `actions.get` until the action reaches a final status, until `until` matches, or until `timeoutMs` elapses. It returns a result to branch on and does not throw on a timeout.

```ts
const result = await client.actions.waitFor(actionId, {
  until: ["AWAITING_APPROVAL", "READY_TO_SIGN"], // optional: a status, a list, or a function
  timeoutMs: 60_000, // default 60 000
  pollIntervalMs: 2_000, // default 2 000
});

switch (result.outcome) {
  case "blocked": // refused; see result.action.statusReason
  case "awaiting_approval": // the owner has to approve (only when `until` asked to stop there)
  case "confirmed": // confirmed on chain
  case "failed": // the transaction failed or did not match
  case "rejected":
  case "expired":
  case "cancelled":
  case "revoked": // ended without a confirmed transaction
  case "in_progress": // `until` matched while the action is still moving, e.g. READY_TO_SIGN
  case "timed_out": // timeoutMs elapsed; result.action is the last state read
}
```

Without `until`, `waitFor` stops only at a final status. Approval and signing are done by a person, so that can take minutes; choose `timeoutMs` to suit, or stop early with `until` and check again later with `actions.get`. In each branch `result.action.status` is narrowed to the matching statuses.

## Webhooks

Instead of polling, Terragent can call your server when an action of your project's agents changes status. Add an endpoint (an `https://` URL) to the project in the developer dashboard. Its signing secret, `whsec_…`, is shown once, when the endpoint is added: store it on your server.

Each delivery is a `POST` with a JSON body and a `Terragent-Signature` header. Check the signature before you act on the body: without that check, anyone who learns your URL can send you made-up events. `verifyWebhookSignature` does the check with WebCrypto, so the same code runs in Node, Cloudflare Workers, Deno and Bun.

```ts
import { TerragentWebhookSignatureError, verifyWebhookSignature } from "@terragent/sdk";

// A handler that takes a web-standard Request (Hono, Next.js route handlers, Workers, Deno, Bun).
export async function POST(request: Request): Promise<Response> {
  let event;
  try {
    event = await verifyWebhookSignature({
      payload: await request.text(), // the raw body, exactly as received
      header: request.headers.get("terragent-signature"),
      secret: process.env.TERRAGENT_WEBHOOK_SECRET!,
    });
  } catch (error) {
    if (error instanceof TerragentWebhookSignatureError) {
      return new Response("invalid signature", { status: 400 }); // error.reason says why
    }
    throw error;
  }

  if (event.type === "action.status_changed") {
    const { actionId, status, previousStatus, statusReason } = event.data;
    // The event is thin on purpose. Read the action when you need more:
    // const action = await client.actions.get(actionId);
  }
  return new Response(null, { status: 204 });
}
```

Things to know:

- **Verify the raw body.** Pass the body exactly as it arrived, as a string or as bytes. A body that was parsed and serialised again has other bytes, and the check fails with `SIGNATURE_MISMATCH`. In Express, read it with `express.raw({ type: "application/json" })` on the webhook route and pass `req.body` (a `Buffer`).
- **What is checked.** The header is `t=<unix seconds>,v1=<hex>`, where `v1` is the HMAC-SHA256 of `` `${t}.${rawBody}` `` keyed with the whole secret string. The signature is compared in constant time, and `t` must be within `toleranceSeconds` (default 300) of your server's clock, so a captured delivery cannot be replayed later. A failure rejects with `TerragentWebhookSignatureError`, whose `reason` is one of `MISSING_HEADER`, `MALFORMED_HEADER`, `NO_V1_SIGNATURE`, `SIGNATURE_MISMATCH`, `TIMESTAMP_OUTSIDE_TOLERANCE` or `INVALID_PAYLOAD`.
- **Events.** `action.status_changed` carries `actionId`, `agentId`, `status`, `previousStatus` (null for a new action) and `statusReason`. `webhook.test` is what the dashboard's "Send test event" button sends. The type is `WebhookEvent`; more event types may be added, so answer `2xx` to the ones you do not handle.
- **Answer fast, with a 2xx.** Any `2xx` within 5 seconds counts as delivered. Anything else, a redirect included, is tried again after about 1 minute, 5 minutes, 30 minutes and 2 hours, then every 6 hours, 8 attempts in all. After 20 failed attempts in a row Terragent disables the endpoint until you enable it again in the dashboard.
- **Expect repeats and reordering.** An event can arrive more than once: `event.id` is the same on every attempt (it is also in the `Terragent-Event-Id` header), so keep the ids you have handled. A retried event can arrive after a later one, so act on the action's current state, from `client.actions.get`, not on the order of arrival.
- **The secret belongs to one endpoint.** It cannot be shown again or changed. If it leaks, delete the endpoint and add it again, which gives a new secret.

## Idempotency

A proposal carries an idempotency key. Terragent creates one action per key: if it sees the same key with the same proposal again, it returns the first action with `idempotentReplay: true` instead of creating a second one.

- If you pass no key, the SDK generates a random one and returns it as `idempotencyKey`. It is also set on any error thrown after the request was started (`error.idempotencyKey`), so you can repeat the proposal safely after a timeout or a network failure.
- The SDK's own retries always reuse the same key and the same body.
- To be safe across a crash of your process, generate the key yourself, store it with the payment you intend to make, then propose:

  ```ts
  import { generateIdempotencyKey } from "@terragent/sdk";

  const idempotencyKey = generateIdempotencyKey();
  await saveIntent({ invoice: 42, idempotencyKey }); // your storage
  await client.actions.propose(proposal, { idempotencyKey });
  ```

- A key is 8 to 128 characters from letters, digits, dot, underscore, colon and hyphen, so a stable name of your own such as `invoice-42` also works.
- Using a key again for a different proposal fails with `TerragentIdempotencyKeyReusedError`. Use a new key for a new proposal.
- Two proposals with different keys are two actions, even if they ask for the same transfer.

Agent registration has no idempotency key. It is never retried automatically; after a network failure, check `client.agents.list()` before registering again.

## Errors

Every error the SDK throws extends `TerragentError`.

| Class                                | When                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `TerragentInputError`                | An argument was rejected before anything was sent: a malformed API key, a `number` amount, an invalid idempotency key.                    |
| `TerragentApiError`                  | The API answered with an error. Subclasses below.                                                                                         |
| `TerragentAuthenticationError`       | `UNAUTHENTICATED`: the API did not accept the key.                                                                                        |
| `TerragentInsufficientScopeError`    | `INSUFFICIENT_SCOPE`: the key lacks the scope the call needs.                                                                             |
| `TerragentValidationError`           | `VALIDATION_FAILED`: see `details` for the fields.                                                                                        |
| `TerragentRateLimitError`            | `RATE_LIMITED`: see `retryAfterSeconds`.                                                                                                  |
| `TerragentIdempotencyKeyReusedError` | `IDEMPOTENCY_KEY_REUSED`: the key was used for a different proposal.                                                                      |
| `TerragentNotFoundError`             | `NOT_FOUND`: no such resource, or it belongs to someone else.                                                                             |
| `TerragentPlanLimitError`            | `PLAN_LIMIT_REACHED` (HTTP 402): the account's plan does not allow it. See `limit`, `plan`, `allowed`, `used`, `periodEnd`, `upgradeUrl`. |
| `TerragentConnectionError`           | No response was received.                                                                                                                 |
| `TerragentTimeoutError`              | No response within `timeoutMs`. A subclass of `TerragentConnectionError`.                                                                 |
| `TerragentAbortError`                | The `AbortSignal` you passed fired.                                                                                                       |

A `TerragentApiError` carries:

- `status`: the HTTP status;
- `code`: one of the API's error codes (`ERROR_CODES`), or `"UNKNOWN_ERROR"`;
- `message`: the API's message, which is safe to show to a user;
- `requestId`: quote it when you report a problem;
- `details`: field-level problems, as `{ path, message }`;
- `retryable`: whether sending the same request again later may succeed;
- `retryAfterSeconds`: the `Retry-After` header, when there was one.

```ts
import {
  TerragentApiError,
  TerragentConnectionError,
  TerragentRateLimitError,
  TerragentValidationError,
} from "@terragent/sdk";

try {
  await client.actions.propose(proposal);
} catch (error) {
  if (error instanceof TerragentValidationError) {
    for (const { path, message } of error.details) console.error(path, message);
  } else if (error instanceof TerragentRateLimitError) {
    console.error(`Rate limited. Retry after ${error.retryAfterSeconds ?? "a while"} s`);
  } else if (error instanceof TerragentConnectionError) {
    // Nothing came back. Propose again with error.idempotencyKey to be safe.
  } else if (error instanceof TerragentApiError) {
    console.error(error.code, error.status, error.message, error.requestId);
  } else {
    throw error;
  }
}
```

If the response is not a Terragent error at all, for example an HTML page from a proxy, you still get a `TerragentApiError` with the status, the request id from the response headers when there is one, and the start of the body in `rawBody`. Its `code` is `"UNKNOWN_ERROR"`, except that a 401, 404 or 429 is still mapped to its class. A code this SDK version does not know is kept in `serverCode`.

If two copies of the package are loaded, for example one as ESM and one as CommonJS, `instanceof` does not match across them. `isTerragentError(error)` and `isTerragentApiError(error, "RATE_LIMITED")` do.

No error contains the API key. Messages, causes and anything the server sent are redacted first.

## Retries and timeouts

The SDK retries only what is safe to repeat.

| Request                                                                                  | Retried automatically              |
| ---------------------------------------------------------------------------------------- | ---------------------------------- |
| Any `GET` (`health`, `meta`, `agents.list`, `agents.get`, `actions.get`, `actions.list`) | Yes                                |
| `actions.propose`                                                                        | Yes, with the same idempotency key |
| `agents.register`                                                                        | Never                              |

A safe request is retried after a network failure, a timeout, HTTP 429 or HTTP 5xx. No other 4xx is retried. There are at most `maxRetries` retries (default 2, so three attempts), with exponential backoff and jitter: about 0.25 to 0.5 s, then 0.5 to 1 s, doubling up to 8 s. If the response has a `Retry-After` header the SDK waits at least that long. If `Retry-After` is longer than 60 seconds the SDK does not wait: it throws at once, with `retryAfterSeconds` set, so you can schedule the retry yourself.

`timeoutMs` (default 20 000) applies to each attempt, including reading the body. Every method also takes `{ signal, timeoutMs }` as its last argument:

```ts
const controller = new AbortController();
const agents = await client.agents.list({ signal: controller.signal, timeoutMs: 5_000 });
```

The SDK never follows redirects, so the API key is never sent to an address other than `baseUrl`.

## Rate limits

The API rate-limits developer requests. When you exceed the limit it answers HTTP 429 with the code `RATE_LIMITED`. The SDK retries safe requests as described above, then throws `TerragentRateLimitError`.

The limit for a project is reported to the signed-in project owner together with the project's usage. An API key cannot read it. `waitFor` sends one request per poll, so keep `pollIntervalMs` generous if you wait for many actions at once.

## Pagination

`actions.list` returns one page, `{ items, nextCursor }`. `actions.iterate` follows `nextCursor` for you.

```ts
const page = await client.actions.list({ agentId, status: "CONFIRMED", limit: 50 });

for await (const action of client.actions.iterate({ agentId })) {
  console.log(action.id, action.status);
}
```

`limit` is the page size, from 1 to 100; the API's default is 25. `agents.list` returns every agent of the project as `{ items }`, without pages.

## Configuration

```ts
const client = new Terragent({
  apiKey, // required: tg_test_…
  baseUrl: "https://terragent.tech", // default
  timeoutMs: 20_000, // default, per attempt
  maxRetries: 2, // default
  fetch: customFetch, // optional: defaults to the global fetch
});
```

`baseUrl` must use https. Plain http is accepted for `localhost` only.

## Keeping the API key safe

- The key is sent only in the `Authorization: Bearer` header, only to `baseUrl`, and not to the public endpoints (`health`, `meta`).
- It is validated locally. Anything that is not a `tg_test_…` key is refused before a request is made.
- It never appears in an error, in `String(client)`, `JSON.stringify(client)` or `console.log(client)`. `client.apiKeyPrefix` gives the non-secret identifier shown in the developer dashboard.
- The SDK does not log.
- Keep the key on a server. Code that runs in a browser hands the key to whoever opens the page.
- A key acts for the project owner and can never do more than a confirmed mandate allows. It cannot widen its own authority.

## API summary

| Method                                                                | Request                           | Scope           |
| --------------------------------------------------------------------- | --------------------------------- | --------------- |
| `client.health()`                                                     | `GET /v1/health`                  | none (public)   |
| `client.meta()`                                                       | `GET /v1/meta`                    | none (public)   |
| `client.agents.register({ name, description?, walletId })`            | `POST /v1/agents`                 | `agents:write`  |
| `client.agents.list()`                                                | `GET /v1/agents`                  | `agents:read`   |
| `client.agents.get(id)`                                               | `GET /v1/agents/:id`              | `agents:read`   |
| `client.actions.propose(proposal, { idempotencyKey? })`               | `POST /v1/actions`                | `actions:write` |
| `client.actions.get(id)`                                              | `GET /v1/actions/:id`             | `actions:read`  |
| `client.actions.list({ agentId?, status?, limit?, cursor? })`         | `GET /v1/actions`                 | `actions:read`  |
| `client.actions.iterate({ agentId?, status?, limit? })`               | `GET /v1/actions`, page by page   | `actions:read`  |
| `client.actions.waitFor(id, { until?, timeoutMs?, pollIntervalMs? })` | `GET /v1/actions/:id`, repeatedly | `actions:read`  |

Helpers: `transferProposal`, `swapProposal` (test networks only, see [Swaps](#swaps-test-networks-only)), `parseUnits`, `formatUnits`, `generateIdempotencyKey`, `isTerminalStatus`, `isTerragentError`, `isTerragentApiError`, `verifyWebhookSignature` (no request: it checks a webhook delivery, see [Webhooks](#webhooks)). Constants: `ACTION_STATUSES`, `TERMINAL_ACTION_STATUSES`, `ACTION_TYPES`, `ERROR_CODES`, `MAX_UINT256`, `SDK_VERSION`, `WEBHOOK_EVENT_TYPES`, `WEBHOOK_SIGNATURE_HEADER`.

An agent registered with an API key is always an `EXTERNAL` agent. An API key sees only the agents of its own project and can propose only for them.

## Status

Terragent is live on mainnet. Read this before you build on it.

- **Eleven EVM mainnets, and their test networks.** Ethereum, Base, BNB Smart Chain, Arbitrum One, Polygon PoS, OP Mainnet, Avalanche C-Chain, Unichain, World Chain, Ink and Soneium, each with its test network (Ethereum Sepolia, Base Sepolia, BNB Smart Chain Testnet, Arbitrum Sepolia, Polygon Amoy, OP Sepolia, Avalanche Fuji C-Chain, Unichain Sepolia, World Chain Sepolia, Ink Sepolia, Soneium Minato). `client.meta()` lists every chain with `executable` and `unavailableReasons`: `MAINNET_DISABLED` while a deployment has mainnet switched off, `RPC_NOT_CONFIGURED` while no endpoint is configured for that chain. `mainnetEnabled` says whether the deployment executes on mainnets.
- **Assets.** The native currency of each chain; USDC issued natively by Circle on every listed chain except BNB Smart Chain and Soneium; USDT issued natively by Tether on Ethereum and Avalanche C-Chain. No bridged token. `client.meta().assets` is the full list, with `isTestAsset` true for the test-network assets. Identify a token by `assetId` or contract address, never by symbol alone.
- **Real funds.** On a mainnet, an approved and signed action moves real funds, and blockchain transactions cannot be reversed. Terragent cannot recover a lost wallet or undo a transaction. Start on a test network, then with small amounts.
- **No third-party audit.** No security audit or penetration test has been carried out by a third party, and Terragent holds no certification. The full flow was verified end to end on a test network with a real transaction; the first mainnet transactions are the first verification on mainnet.
- **API keys begin with `tg_test_`.** That is a historical prefix, not a statement about the network: a key works on every network the deployment has enabled, mainnets included. This version of the SDK accepts only keys with that prefix.
- **Transfers everywhere; swaps on test networks only.** A `SWAP` executes on Ethereum Sepolia and Base Sepolia, through one reviewed Uniswap V3 pool per pair, paying the native currency for a listed token. It is refused on every mainnet whatever the deployment's settings. `client.meta().actionTypes` says where each type can execute and `client.meta().swap` lists the venues.
- **Plans and limits.** Terragent is priced by plan, each with a monthly allowance of actions: see [terragent.tech/pricing](https://terragent.tech/pricing). The Free plan covers 1 agent, 50 actions a month and 1 API key. When an account reaches a limit of its plan, the API answers `402 PLAN_LIMIT_REACHED` and the SDK throws `TerragentPlanLimitError`, which says which limit was reached and when the period ends. Terragent takes nothing out of the transactions themselves.
- **The API may change before 1.0**, and so may this SDK. Pin the version you use.
- **Published on npm**, with the source at [github.com/terragent/sdk](https://github.com/terragent/sdk). Breaking changes will be stated in the [changelog](https://github.com/terragent/sdk/blob/main/CHANGELOG.md).
- **Other clients.** The same API from Python: [`terragent` on PyPI](https://pypi.org/project/terragent/). For AI assistants: the MCP server [`@terragent/mcp`](https://www.npmjs.com/package/@terragent/mcp).
- **Where it is built.** The SDK is developed, tested and released from Terragent's main repository, where its tests include a conformance check against the API contract. The public repository carries the source of each release. Report a problem at [github.com/terragent/sdk/issues](https://github.com/terragent/sdk/issues); report a security issue as described at [terragent.tech/legal/security-disclosure](https://terragent.tech/legal/security-disclosure), not in a public issue.
- **Licence:** Apache-2.0. See `LICENSE`.
