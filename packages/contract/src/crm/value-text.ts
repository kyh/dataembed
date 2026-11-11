import type { JsonValue } from "./value-schema";
import { isCalendarDate, isJsonObject, jsonValueSchema } from "./value-schema";

const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const ISO_TIMESTAMP_INPUT =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[Tt ](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?:[Zz]|[+-](?<offsetHour>\d{2})(?::?(?<offsetMinute>\d{2}))?)?)?$/u;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const URL_OR_DOMAIN = /^(?:https?:\/\/)?[^\s/?#@]+\.[^\s/?#@]+(?:[/?#]\S*)?$/iu;
/** A scheme, not a bare domain's port (`acme.com:8080`). */
const URL_SCHEME = /^(?<scheme>[a-z][a-z\d+.-]*):(?!\d+(?:[/?#]|$))/iu;
const WEB_SCHEMES = new Set(["http", "https"]);

const inRange = (text: string | undefined, max: number) =>
  text === undefined || Number(text) <= max;

/** What Postgres accepts for timestamp input, and the `YYYY-MM-DD HH:MM:SS+00` form it prints. */
export const isIsoTimestamp = (text: string) => {
  const parts = ISO_TIMESTAMP_INPUT.exec(text)?.groups;
  return (
    parts !== undefined &&
    isCalendarDate(parts.date ?? "") &&
    inRange(parts.hour, 23) &&
    inRange(parts.minute, 59) &&
    inRange(parts.second, 60) &&
    inRange(parts.offsetHour, 15) &&
    inRange(parts.offsetMinute, 59)
  );
};

export const isDecimalText = (text: string): text is `${number}` => DECIMAL_TEXT.test(text);

export const isNumericText = (text: string) => text.length <= 100 && isDecimalText(text);

/** A double holds every decimal of up to this many significant digits. */
export const MAX_EXACT_DIGITS = 15;

/** Not `/0+$/`: it retries from every zero of a run, quadratic in a numeric's many digits. */
const withoutTrailingZeros = (digits: string) => {
  let end = digits.length;
  while (digits[end - 1] === "0") {
    end -= 1;
  }
  return digits.slice(0, end);
};

export const significantDigits = (text: string) => {
  const [mantissa = ""] = text.replace(/^[+-]/u, "").split(/[eE]/u);
  return withoutTrailingZeros(mantissa.replace(".", "")).replace(/^0+/u, "").length;
};

/** A decimal's exact value, `0.digits × 10^point`: its digits have no outer zeros, zero none. */
export interface Decimal {
  digits: string;
  negative: boolean;
  point: number;
}

/** No stored number's point is further from its digits: a numeric's whole digits stop here. */
const MAX_POINT = 131_072;

/**
 * Null past `MAX_POINT` too: only text holds such a number, and no one could read its zeros
 * written out.
 */
export const parseDecimal = (text: string): Decimal | null => {
  if (!isDecimalText(text)) {
    return null;
  }
  const [mantissa = "", exponent = "0"] = text.split(/[eE]/u);
  const [whole = "", fraction = ""] = mantissa.replace(/^[+-]/u, "").split(".");
  const written = `${whole}${fraction}`;
  const unpadded = written.replace(/^0+/u, "");
  const digits = withoutTrailingZeros(unpadded);
  if (digits === "") {
    return { digits, negative: false, point: 0 };
  }
  const point = whole.length - written.length + unpadded.length + Number(exponent);
  return Math.abs(point) > MAX_POINT ? null : { digits, negative: text.startsWith("-"), point };
};

export const isSameDecimal = (a: string, b: string) => {
  const [first, second] = [parseDecimal(a), parseDecimal(b)];
  return first === null || second === null
    ? a === b
    : first.digits === second.digits &&
        first.negative === second.negative &&
        first.point === second.point;
};

/** The one wording of a written value's refusal: the record service's, and the inline editor's. */
export const valueRefusalText = (label: string, problem: string | undefined): string =>
  `${label}: ${problem ?? "Invalid value"}`;

export const valueText = (value: JsonValue | undefined): string => {
  if (value === undefined || value === null) {
    return "";
  }
  if (Array.isArray(value)) {
    return value.map((item) => valueText(item)).join(", ");
  }
  return isJsonObject(value) ? JSON.stringify(value) : String(value);
};

export const jsonText = (value: JsonValue | undefined, indent?: number): string =>
  value === undefined || value === null ? "" : JSON.stringify(value, null, indent);

// Code-unit order, not localeCompare: collation can rank distinct keys equal, leaving their order
// to the input's.
export const byCodeUnit = (a: string, b: string) => Number(a > b) - Number(a < b);

const sortedKeys = (value: JsonValue): JsonValue => {
  if (Array.isArray(value)) {
    return value.map(sortedKeys);
  }
  if (!isJsonObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => byCodeUnit(a, b))
      .map(([key, nested]) => [key, sortedKeys(nested)]),
  );
};

/** Postgres jsonb hands objects back in its own key order. */
export const canonicalJson = (value: JsonValue) => JSON.stringify(sortedKeys(value));

/** Equal whatever their key order; absent is not null. */
export const sameJson = (a: JsonValue | undefined, b: JsonValue | undefined) =>
  a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b));

/** An email field value's shape: a name, an `@` and a host with a dot, and no spaces. */
export const isEmailText = (text: string) => EMAIL.test(text);

/**
 * A url field value's shape: an http(s) URL or a bare host (`acme.com/pricing`) whose host has a
 * dot, so `localhost` and `N/A` aren't one. Text like `javascript:x.y` still passes: `webLink`
 * decides what opens.
 */
export const isUrlOrDomain = (text: string) => URL_OR_DOMAIN.test(text);

export type WebLink = { href: string; kind: "link" } | { kind: "blocked" };

const BLOCKED: WebLink = { kind: "blocked" };

/**
 * A url field's text as a link, a bare domain read as https. Only http(s) opens: a url value is
 * checked for its shape alone (`isUrlOrDomain`), so this is what keeps `javascript:` and the like
 * from rendering as links. Blocked for a one-word `scheme:…` of any other scheme; null for text
 * that isn't link-shaped (`TBD: ask Sam`, `N/A`, blank), which shows as plain text.
 */
export const webLink = (text: string): WebLink | null => {
  const trimmed = text.trim();
  const scheme = URL_SCHEME.exec(trimmed)?.groups?.scheme?.toLowerCase();
  if (scheme === undefined ? !isUrlOrDomain(trimmed) : /\s/u.test(trimmed)) {
    return null;
  }
  if (scheme !== undefined && !WEB_SCHEMES.has(scheme)) {
    return BLOCKED;
  }
  const href = scheme === undefined ? `https://${trimmed}` : trimmed;
  return URL.canParse(href) ? { href, kind: "link" } : null;
};

/** Null for empty text (the field is cleared), undefined for text that isn't JSON. */
export const jsonFromText = (text: string): JsonValue | undefined => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  try {
    const parsed = jsonValueSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};
