import { TerragentInputError } from "./errors";

/**
 * Developer API key handling.
 *
 * A key looks like `tg_test_<10 characters>_<43 characters>`. The first two
 * parts are a non-secret identifier (shown in the developer dashboard); the
 * last part is the secret.
 */

const API_KEY_RE = /^tg_test_[A-Za-z0-9]{10}_[A-Za-z0-9_-]{43}$/;
const PREFIX_LENGTH = "tg_test_".length + 10;

const HEX_PRIVATE_KEY_RE = /^(0x)?[0-9a-fA-F]{64}$/;
const SEED_PHRASE_WORD_COUNTS = [12, 15, 18, 21, 24];

const NEVER_KEYS =
  "Terragent never asks for, accepts or handles private keys or seed phrases. Nothing was sent. " +
  "If that secret has been pasted, logged or stored anywhere it should not be, treat the wallet as exposed. " +
  "Pass a Terragent developer API key (tg_test_…) instead.";

function looksLikeSeedPhrase(value: string): boolean {
  const words = value.trim().split(/\s+/);
  return (
    SEED_PHRASE_WORD_COUNTS.includes(words.length) && words.every((word) => /^[a-z]+$/.test(word))
  );
}

/**
 * Check that a value is a Terragent API key. The error never repeats the value
 * it was given, because a rejected value may be some other secret.
 *
 * @internal
 */
export function assertApiKey(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    throw new TerragentInputError(
      "apiKey is required. Create a key in the Terragent developer dashboard and pass it explicitly, " +
        "for example new Terragent({ apiKey: process.env.TERRAGENT_API_KEY }).",
    );
  }
  if (typeof value !== "string") {
    throw new TerragentInputError("apiKey must be a string.");
  }
  if (API_KEY_RE.test(value)) return value;

  if (HEX_PRIVATE_KEY_RE.test(value.trim())) {
    throw new TerragentInputError(
      `The value passed as apiKey looks like a private key. ${NEVER_KEYS}`,
    );
  }
  if (looksLikeSeedPhrase(value)) {
    throw new TerragentInputError(
      `The value passed as apiKey looks like a seed phrase. ${NEVER_KEYS}`,
    );
  }
  if (API_KEY_RE.test(value.trim())) {
    throw new TerragentInputError(
      "apiKey has leading or trailing whitespace (often a newline from an environment file). Remove it.",
    );
  }
  if (/^bearer\s/i.test(value)) {
    throw new TerragentInputError('Pass the API key itself, without the "Bearer " prefix.');
  }
  if (value.startsWith("tg_live_")) {
    throw new TerragentInputError(
      "Terragent API keys begin with tg_test_ (a prefix kept from the preview), and they work on every enabled network, main networks included. A tg_live_ key is not a Terragent key. Nothing was sent.",
    );
  }
  throw new TerragentInputError(
    "apiKey is not a Terragent API key. Expected the full key that was shown once when it was created: " +
      "tg_test_, a 10-character id, an underscore and a 43-character secret. Nothing was sent.",
  );
}

/** The non-secret identifier of a key, for example `tg_test_AbCdEfGhIj`. @internal */
export function apiKeyPrefix(apiKey: string): string {
  return apiKey.slice(0, PREFIX_LENGTH);
}

/**
 * Build a function that removes the key from any text. Applied to every string
 * that can end up in an error.
 *
 * @internal
 */
export function createRedactor(apiKey: string): (text: string) => string {
  const prefix = apiKeyPrefix(apiKey);
  const secret = apiKey.slice(PREFIX_LENGTH + 1);
  return (text) =>
    text.includes(secret)
      ? text.split(apiKey).join(`${prefix}_[redacted]`).split(secret).join("[redacted]")
      : text;
}
