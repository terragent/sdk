# Changelog

All notable changes to `@terragent/sdk`. Versions follow semantic versioning.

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
