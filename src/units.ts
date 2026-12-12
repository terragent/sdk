import { TerragentInputError } from "./errors";

/**
 * Base-unit arithmetic.
 *
 * Token quantities are always integers in the asset's smallest unit: `bigint`
 * in memory, canonical decimal strings on the wire. Nothing here uses floating
 * point, and nothing rounds.
 */

/** Largest amount an EVM token can represent. */
export const MAX_UINT256 = (1n << 256n) - 1n;

const MAX_DECIMALS = 36;
const BASE_UNIT_RE = /^(0|[1-9][0-9]*)$/;
const DECIMAL_RE = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;

function describe(value: unknown): string {
  if (typeof value === "string")
    return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") {
    return String(value);
  }
  if (value === null) return "null";
  return typeof value;
}

function assertDecimals(decimals: unknown): asserts decimals is number {
  if (
    typeof decimals !== "number" ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > MAX_DECIMALS
  ) {
    throw new TerragentInputError(
      `decimals must be an integer from 0 to ${MAX_DECIMALS}, received ${describe(decimals)}.`,
    );
  }
}

/**
 * Convert a human decimal string such as `"1.5"` to base units.
 *
 * Strict and exact: the value must be a string (a JavaScript `number` is
 * rejected, because floating point cannot represent decimal amounts exactly),
 * with no sign, no exponent, no thousands separators, and no more fractional
 * digits than the asset has. It never rounds.
 *
 * ```ts
 * parseUnits("1.5", 6); // 1500000n
 * parseUnits("0.0000001", 6); // throws: too many decimal places
 * ```
 *
 * @throws TerragentInputError
 */
export function parseUnits(value: string, decimals: number): bigint {
  assertDecimals(decimals);
  if (typeof value !== "string") {
    throw new TerragentInputError(
      `parseUnits needs the amount as a decimal string such as "1.5", received ${describe(value)}` +
        (typeof value === "number"
          ? ". A JavaScript number cannot represent token amounts exactly; pass the amount as a string."
          : "."),
    );
  }
  const trimmed = value.trim();
  if (!DECIMAL_RE.test(trimmed)) {
    throw new TerragentInputError(
      `Not a plain decimal number: ${describe(value)}. Use digits with an optional fraction, for example "1.5": no sign, exponent or separators.`,
    );
  }
  const [whole = "0", fraction = ""] = trimmed.split(".");
  if (fraction.length > decimals) {
    throw new TerragentInputError(
      `Too many decimal places: ${fraction.length} given, the asset supports ${decimals}. Amounts are never rounded.`,
    );
  }
  const result =
    BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  if (result > MAX_UINT256)
    throw new TerragentInputError("Amount exceeds the largest token amount (uint256).");
  return result;
}

/**
 * Convert base units to an exact human decimal string without trailing zeros.
 *
 * ```ts
 * formatUnits(1500000n, 6); // "1.5"
 * ```
 *
 * @throws TerragentInputError
 */
export function formatUnits(value: bigint, decimals: number): string {
  assertDecimals(decimals);
  if (typeof value !== "bigint") {
    throw new TerragentInputError(
      `formatUnits needs the amount as a bigint in base units, received ${describe(value)}. Convert a base-unit string with BigInt("1500000").`,
    );
  }
  if (value < 0n) throw new TerragentInputError("Negative amounts are not supported.");
  if (decimals === 0) return value.toString();
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : whole.toString();
}

/**
 * Validate an amount in base units and return its canonical wire form.
 *
 * Accepts a non-negative `bigint` or a canonical integer string. Rejects a
 * JavaScript `number`, decimals, signs, exponents and leading zeros.
 *
 * @internal
 */
export function toBaseUnitString(value: unknown, field: string): string {
  if (typeof value === "number") {
    throw new TerragentInputError(
      `${field} must be a bigint or a base-unit integer string, not a JavaScript number (received ${describe(value)}). ` +
        `Floating point cannot represent token amounts exactly. Use parseUnits("1.5", decimals) to get base units.`,
    );
  }
  let text: string;
  if (typeof value === "bigint") {
    if (value < 0n) throw new TerragentInputError(`${field} must not be negative.`);
    text = value.toString();
  } else if (typeof value === "string") {
    if (value.length > 78 || !BASE_UNIT_RE.test(value)) {
      throw new TerragentInputError(
        `${field} must be an integer in base units with no decimal point, sign or leading zeros, received ${describe(value)}. ` +
          `Use parseUnits("1.5", decimals) to convert a human amount.`,
      );
    }
    text = value;
  } else {
    throw new TerragentInputError(
      `${field} must be a bigint or a base-unit integer string, received ${describe(value)}.`,
    );
  }
  if (BigInt(text) > MAX_UINT256) {
    throw new TerragentInputError(`${field} exceeds the largest token amount (uint256).`);
  }
  return text;
}
