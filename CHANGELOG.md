# Changelog

All notable changes to `@terragent/sdk`. Versions follow semantic versioning.

## 0.3.0 (12 December 2026)

- `swapProposal({ agentId, walletId, mandateId, chainId, assetInId, amountInBaseUnits, assetOutId, minAmountOutBaseUnits, description? })`
  builds a `SWAP` proposal: an exact amount of a network's native currency for
  at least a minimum of a listed token. Swaps execute on test networks only.
- `ActionProposal` is now `TransferActionProposal | SwapActionProposal`: the
  intent's shape follows the action type. A `SWAP` proposal carrying a
  transfer's intent, which the API used to record and block, is refused by the
  SDK and by the API.
- New fields the API returns: `Action.swap`, `PolicyEvaluation.swap` (the quote
  a swap's minimum was held to), `Execution.swapAmountOutBaseUnits`,
  `MetaResponse.swap`, and `environments` on each entry of
  `MetaResponse.actionTypes`. New reason codes for swaps, and a new
  `DecodedTransaction` kind, `UNISWAP_V3_EXACT_INPUT_SINGLE`.
- `transferProposal` and `swapProposal` take an optional `basedOnMessageId`: the id
  of a message sent to the agent (a research hand-off) that the proposal is
  based on. It is recorded with the action and grants nothing; the proposal is
  checked exactly as without it.

## 0.2.0 (12 December 2026)

- `verifyWebhookSignature({ payload, header, secret, toleranceSeconds? })`
  checks the `Terragent-Signature` header of a webhook delivery against the raw
  body (HMAC-SHA256, constant-time comparison, 300 second tolerance by
  default) and returns the typed event. WebCrypto only.
- Types for the events an endpoint receives (`WebhookEvent`,
  `ActionStatusChangedEvent`, `WebhookTestEvent`), and a new error class,
  `TerragentWebhookSignatureError`, with the reason a delivery was refused.

## 0.1.2 (12 December 2026)

- New error class `TerragentPlanLimitError` for the API's `PLAN_LIMIT_REACHED`
  answer (HTTP 402). It carries which limit was reached (actions, agents or
  API keys), the plan, the allowance, what has been used, when the period ends
  and where to upgrade.
- Types for the plan-limit details.
- The package now links to its public source repository.

## 0.1.1 (8 December 2026)

- First release through npm trusted publishing. No code changes.

## 0.1.0 (8 December 2026)

- First release: register an agent, propose actions for a user to approve and
  sign in their own wallet, read proposals and their outcomes, typed errors,
  retries with idempotency keys, pagination and `waitFor`.
