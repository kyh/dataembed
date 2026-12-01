import { createHash } from "node:crypto";

import type { SortDirection } from "@repo/contract/filter/filter-schema";
import { z } from "zod";

import type { Comparable } from "./binding.ts";
import { validationError } from "./errors.ts";
import type { ParamList } from "./sql.ts";

const MAX_CURSOR_LENGTH = 8192;
export const MAX_CURSOR_OFFSET = 100_000;

export type CursorPosition =
  | { key: (string | null)[]; kind: "keyset"; sorts: (string | null)[] }
  | { kind: "offset"; offset: number };

export interface SortTerm extends Comparable {
  direction: SortDirection;
}

const cursorSchema = z.union([
  z.object({
    h: z.string(),
    k: z.array(z.string().nullable()),
    s: z.array(z.string().nullable()),
    v: z.literal(1),
  }),
  z.object({
    h: z.string(),
    o: z.number().int().min(0).max(MAX_CURSOR_OFFSET),
    v: z.literal(1),
  }),
]);

export const cursorSignature = (sorts: readonly SortTerm[], key: readonly Comparable[]) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        sorts.map((sort) => [sort.expression, sort.direction]),
        key.map((part) => part.expression),
      ]),
    )
    .digest("base64url")
    .slice(0, 16);

export const encodeCursor = (position: CursorPosition, signature: string) => {
  const payload =
    position.kind === "offset"
      ? { h: signature, o: position.offset, v: 1 }
      : { h: signature, k: position.key, s: position.sorts, v: 1 };

  return Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
};

const invalidCursor = () =>
  validationError("Invalid or expired cursor. Reload the list from the start.");

const parseCursorJson = (cursor: string) => {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf-8")));
  } catch {
    throw invalidCursor();
  }
};

export const decodeCursor = (
  cursor: string,
  expected: { keyCount: number | null; signature: string; sortCount: number },
) => {
  if (cursor.length === 0 || cursor.length > MAX_CURSOR_LENGTH || !/^[\w-]+$/u.test(cursor)) {
    throw invalidCursor();
  }

  const parsed = parseCursorJson(cursor);

  if (parsed.h !== expected.signature) {
    throw invalidCursor();
  }

  if ("o" in parsed) {
    if (expected.keyCount !== null) {
      throw invalidCursor();
    }

    return { kind: "offset", offset: parsed.o } satisfies CursorPosition;
  }

  if (parsed.k.length !== expected.keyCount || parsed.s.length !== expected.sortCount) {
    throw invalidCursor();
  }

  return { key: parsed.k, kind: "keyset", sorts: parsed.s } satisfies CursorPosition;
};

const bindComparable = (params: ParamList, comparable: Comparable, text: string) =>
  params.bind(text, comparable.cast, comparable.isArray);

interface OrderedValue {
  sort: SortTerm;
  text: string | null;
}

const termsAfter = (params: ParamList, ordered: readonly OrderedValue[]) => {
  const equalities: string[] = [];
  const terms: string[] = [];

  for (const { sort, text } of ordered) {
    const value = text === null ? null : bindComparable(params, sort, text);
    let after: string | null = null;

    if (sort.direction === "asc") {
      after =
        value === null ? null : `(${sort.expression} > ${value} OR ${sort.expression} IS NULL)`;
    } else {
      after = value === null ? `${sort.expression} IS NOT NULL` : `${sort.expression} < ${value}`;
    }

    if (after !== null) {
      terms.push(equalities.length === 0 ? after : `(${[...equalities, after].join(" AND ")})`);
    }

    equalities.push(
      value === null ? `${sort.expression} IS NULL` : `${sort.expression} = ${value}`,
    );
  }

  return { equalities, terms };
};

const anyOf = (terms: readonly string[]) => {
  if (terms.length === 0) {
    return "FALSE";
  }

  return terms.length === 1 ? terms.join("") : `(${terms.join(" OR ")})`;
};

/** A key with a NULL part pages as an ascending sort: rows sharing that NULL can't be told apart. */
export const keysetPredicate = (
  params: ParamList,
  sorts: readonly SortTerm[],
  key: readonly Comparable[],
  position: Extract<CursorPosition, { kind: "keyset" }>,
) => {
  const sorted = sorts.map((sort, index) => ({ sort, text: position.sorts[index] ?? null }));
  const keyTexts = position.key.flatMap((text) => (text === null ? [] : [text]));

  if (keyTexts.length < key.length) {
    const keyed = key.map((part, index) => ({
      sort: { ...part, direction: "asc" as const },
      text: position.key[index] ?? null,
    }));

    return anyOf(termsAfter(params, [...sorted, ...keyed]).terms);
  }

  const { equalities, terms } = termsAfter(params, sorted);
  const keyValues = key.map((part, index) => bindComparable(params, part, keyTexts[index] ?? ""));
  const keyExpressions = key.map((part) => part.expression);

  const keyAfter =
    key.length === 1
      ? `${keyExpressions.join("")} > ${keyValues.join("")}`
      : `(${keyExpressions.join(", ")}) > (${keyValues.join(", ")})`;

  terms.push(equalities.length === 0 ? keyAfter : `(${[...equalities, keyAfter].join(" AND ")})`);

  return anyOf(terms);
};
