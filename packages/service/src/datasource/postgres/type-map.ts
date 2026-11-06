/**
 * Postgres types → what the SQL compiler needs (`ColumnKind` + an allowlisted cast) and the CRM
 * attribute type a column suggests: the type map of every Postgres-backed kind
 * (`postgresTypeMap`).
 *
 * A column's type is recorded as a canonical source type (`attribute.source_type`), from which
 * `bindColumn` rebuilds the binding without another catalog round trip:
 * - a pg_catalog type: its name (`int4`, `varchar`, `timestamptz`, `inet`, …), plus `citext`;
 * - an enum: its quoted qualified name (`"public"."deal_stage"`), which is also its cast;
 * - anything else: `schema.name`, unquoted (`public.geometry`) — compared as text, read-only.
 * Arrays use the element's source type with `isArray: true`; domains resolve to their base type.
 */
import type { AttributeType } from "@repo/contract/crm/attribute-schema";

import type { ColumnBinding, ColumnKind, SourceTypeMap } from "../source";
import { quoteIdent } from "./sql";

interface PgTypeInfo {
  /** Cast for parameters (`$n::text::<cast>`); `text` when values travel as plain text. */
  cast: string;
  kind: ColumnKind;
  /** Ordered by its text (see `PgColumn.orderAsText`). */
  orderAsText?: boolean;
}

const info = (kind: ColumnKind, cast: string): PgTypeInfo => ({ cast, kind });

/** A text type whose own ordering differs from text's: compared and ordered as text. */
const textOrdered = (): PgTypeInfo => ({ cast: "text", kind: "text", orderAsText: true });

/**
 * Builtin types we understand. String-like types bind as `text` (assignment casts take it into
 * varchar/bpchar/citext); types of kind `other` with a cast here are writable as their text form.
 */
const BUILTIN_TYPES: ReadonlyMap<string, PgTypeInfo> = new Map([
  ["bool", info("boolean", "bool")],
  ["bpchar", info("text", "text")],
  ["char", info("text", "text")],
  ["cidr", info("other", "cidr")],
  ["citext", textOrdered()],
  ["date", info("date", "date")],
  ["float4", info("number", "float4")],
  ["float8", info("number", "float8")],
  ["inet", info("other", "inet")],
  ["int2", info("number", "int2")],
  ["int4", info("number", "int4")],
  ["int8", info("number", "int8")],
  ["interval", info("other", "interval")],
  ["json", info("json", "json")],
  ["jsonb", info("json", "jsonb")],
  ["macaddr", info("other", "macaddr")],
  ["money", info("other", "money")],
  ["name", textOrdered()],
  ["numeric", info("number", "numeric")],
  ["text", info("text", "text")],
  ["time", info("other", "time")],
  ["timestamp", info("timestamp", "timestamp")],
  ["timestamptz", info("timestamp", "timestamptz")],
  ["timetz", info("other", "timetz")],
  ["uuid", info("uuid", "uuid")],
  ["varchar", info("text", "text")],
]);

const OTHER = info("other", "text");

/** `"schema"."name"` with properly doubled quotes: the only non-builtin cast we emit. */
const QUOTED_QUALIFIED_NAME = /^"(?:[^"\0]|"")+"\."(?:[^"\0]|"")+"$/u;

const ALLOWED_CASTS: ReadonlySet<string> = new Set([
  ...[...BUILTIN_TYPES.values()].map((type) => type.cast),
  "text",
]);

/** True for casts the compiler may splice: allowlisted builtins and quoted enum names. */
export const isAllowedCast = (cast: string) =>
  ALLOWED_CASTS.has(cast) || QUOTED_QUALIFIED_NAME.test(cast);

/** Canonical source type of an enum. */
export const enumSourceType = (schema: string, name: string) =>
  `${quoteIdent(schema)}.${quoteIdent(name)}`;

/** Kind and cast for a canonical source type (see the module comment). */
export const pgTypeInfo = (sourceType: string): PgTypeInfo => {
  if (QUOTED_QUALIFIED_NAME.test(sourceType)) {
    return info("enum", sourceType);
  }
  return BUILTIN_TYPES.get(sourceType) ?? OTHER;
};

/**
 * Whether values of this type can be written from their text form. Unknown types (`other` with
 * no cast) are read-only.
 */
export const isWritableType = (sourceType: string) => {
  const { cast, kind } = pgTypeInfo(sourceType);
  return kind !== "other" || cast !== "text";
};

const NAME_TOKEN_SPLIT = /[^a-zA-Z0-9]+|(?<=[a-z0-9])(?=[A-Z])/u;

const nameTokens = (name: string) =>
  new Set(
    name
      .split(NAME_TOKEN_SPLIT)
      .map((token) => token.toLowerCase())
      .filter((token) => token.length > 0),
  );

const EMAIL_HINTS = ["email", "mail"];
const PHONE_HINTS = ["phone", "mobile", "tel", "telephone", "fax"];
const URL_HINTS = ["url", "uri", "website", "web", "domain", "homepage", "link"];
const CURRENCY_HINTS = ["amount", "price", "revenue", "arr", "mrr", "cost", "salary", "budget"];

const hasHint = (tokens: ReadonlySet<string>, hints: readonly string[]) =>
  hints.some((hint) => tokens.has(hint));

const textAttributeType = (name: string): AttributeType => {
  const tokens = nameTokens(name);
  if (hasHint(tokens, EMAIL_HINTS)) {
    return "email";
  }
  if (hasHint(tokens, PHONE_HINTS)) {
    return "phone";
  }
  if (hasHint(tokens, URL_HINTS)) {
    return "url";
  }
  return "text";
};

/**
 * Suggests an attribute type from a column's kind and name. Foreign keys (`record_reference`) and
 * `CHECK (col IN …)` lists (`select`) are decided by the introspector before this runs.
 */
const attributeType: SourceTypeMap["attributeType"] = ({ isArray, kind, name, sourceType }) => {
  if (isArray) {
    return kind === "text" || kind === "enum" ? "multi_select" : "json";
  }
  switch (kind) {
    case "text": {
      return textAttributeType(name);
    }
    case "number": {
      return sourceType === "numeric" && hasHint(nameTokens(name), CURRENCY_HINTS)
        ? "currency"
        : "number";
    }
    case "boolean": {
      return "checkbox";
    }
    case "date": {
      return "date";
    }
    case "timestamp": {
      return "timestamp";
    }
    case "enum": {
      return "select";
    }
    case "json": {
      return "json";
    }
    case "uuid":
    case "other": {
      return "text";
    }
    default: {
      const unknownKind: never = kind;
      return unknownKind;
    }
  }
};

/** Rebuilds a column's binding from its stored metadata (its source type names its kind). */
const bindColumn: SourceTypeMap["bindColumn"] = ({ isArray, name, sourceType }): ColumnBinding => ({
  column: name,
  isArray,
  kind: pgTypeInfo(sourceType).kind,
  sourceType,
});

/** The type map of every kind whose sources are Postgres (connected or managed). */
export const postgresTypeMap: SourceTypeMap = { attributeType, bindColumn };
