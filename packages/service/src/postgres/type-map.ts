import type { AttributeType } from "@repo/contract/crm/attribute-schema";

import type { ColumnKind } from "./source";

interface PgTypeInfo {
  cast: string;
  kind: ColumnKind;
  orderAsText?: boolean;
}

const info = (kind: ColumnKind, cast: string) => ({ cast, kind });

const textOrdered = () => ({ cast: "text", kind: "text", orderAsText: true }) satisfies PgTypeInfo;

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

const QUOTED_QUALIFIED_NAME = /^"(?:[^"\0]|"")+"\."(?:[^"\0]|"")+"$/u;

export const pgTypeInfo: (sourceType: string) => PgTypeInfo = (sourceType: string) => {
  if (QUOTED_QUALIFIED_NAME.test(sourceType)) {
    return info("enum", sourceType);
  }

  return BUILTIN_TYPES.get(sourceType) ?? OTHER;
};

/** A type we know nothing of is compared as text and never written. */
export const isWritableColumn = ({ cast, kind }: { cast: string; kind: ColumnKind }) =>
  kind !== "other" || cast !== "text";

export const isWritableType = (sourceType: string) => isWritableColumn(pgTypeInfo(sourceType));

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

const textAttributeType = (name: string) => {
  const tokens = nameTokens(name);

  if (hasHint(tokens, EMAIL_HINTS)) {
    return "email" satisfies AttributeType;
  }

  if (hasHint(tokens, PHONE_HINTS)) {
    return "phone" satisfies AttributeType;
  }

  if (hasHint(tokens, URL_HINTS)) {
    return "url" satisfies AttributeType;
  }

  return "text" satisfies AttributeType;
};

/** The field type a column suggests: foreign keys and CHECK lists are decided before this. */
export const attributeTypeOf = ({
  isArray,
  kind,
  name,
  sourceType,
}: {
  isArray: boolean;
  kind: ColumnKind;
  name: string;
  sourceType: string;
}) => {
  if (isArray) {
    return (kind === "text" || kind === "enum" ? "multi_select" : "json") satisfies AttributeType;
  }

  switch (kind) {
    case "text": {
      return textAttributeType(name);
    }

    case "number": {
      return (
        sourceType === "numeric" && hasHint(nameTokens(name), CURRENCY_HINTS)
          ? "currency"
          : "number"
      ) satisfies AttributeType;
    }

    case "boolean": {
      return "checkbox" satisfies AttributeType;
    }

    case "date": {
      return "date" satisfies AttributeType;
    }

    case "timestamp": {
      return "timestamp" satisfies AttributeType;
    }

    case "enum": {
      return "select" satisfies AttributeType;
    }

    case "json": {
      return "json" satisfies AttributeType;
    }

    case "uuid":
    case "other": {
      return "text" satisfies AttributeType;
    }

    default: {
      const unknownKind: never = kind;

      return unknownKind;
    }
  }
};

export interface StoredColumn {
  isArray: boolean;
  name: string;
  sourceType: string;
}

/** The binding of a stored column, without another catalog round trip. */
export const bindColumn = ({ isArray, name, sourceType }: StoredColumn) => ({
  column: name,
  isArray,
  kind: pgTypeInfo(sourceType).kind,
  sourceType,
});
