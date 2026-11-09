// A keyset cursor carries the last row's sort values and key as the texts Postgres printed, so
// binding them back is exact. It's signed with the sorts it was made for: replayed against others
// it's refused rather than skipping rows. NULL sorts largest, so b-tree indexes serve both ways.
import { createHash } from "node:crypto";

import type { SortDirection } from "@repo/contract/crm/filter-schema";
import { z } from "zod";

import { validationError } from "./errors";
import type { Comparable } from "./binding";
import type { ParamList } from "./sql";

const MAX_CURSOR_LENGTH = 8192;
export const MAX_CURSOR_OFFSET = 100_000;

export type CursorPosition =
  | { key: string[]; kind: "keyset"; sorts: (string | null)[] }
  | { kind: "offset"; offset: number };

export interface SortTerm extends Comparable {
  direction: SortDirection;
}

const cursorSchema = z.union([
  z.object({
    h: z.string(),
    k: z.array(z.string()),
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
): CursorPosition => {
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
    return { kind: "offset", offset: parsed.o };
  }
  if (parsed.k.length !== expected.keyCount || parsed.s.length !== expected.sortCount) {
    throw invalidCursor();
  }
  return { key: parsed.k, kind: "keyset", sorts: parsed.s };
};

const bindComparable = (params: ParamList, comparable: Comparable, text: string) =>
  params.bind(text, comparable.cast, comparable.isArray);

// `(s1 after v1) OR (s1 = v1 AND s2 after v2) OR … OR (all equal AND key > cursor key)`, "after"
// honouring each direction with NULL largest. Keys are never NULL and always ascend.
export const keysetPredicate = (
  params: ParamList,
  sorts: readonly SortTerm[],
  key: readonly Comparable[],
  position: Extract<CursorPosition, { kind: "keyset" }>,
) => {
  const equalities: string[] = [];
  const terms: string[] = [];
  for (const [index, sort] of sorts.entries()) {
    const text = position.sorts[index] ?? null;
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
  const keyValues = key.map((part, index) =>
    bindComparable(params, part, position.key[index] ?? ""),
  );
  const keyExpressions = key.map((part) => part.expression);
  const keyAfter =
    key.length === 1
      ? `${keyExpressions.join("")} > ${keyValues.join("")}`
      : `(${keyExpressions.join(", ")}) > (${keyValues.join(", ")})`;
  terms.push(equalities.length === 0 ? keyAfter : `(${[...equalities, keyAfter].join(" AND ")})`);
  return terms.length === 1 ? terms.join("") : `(${terms.join(" OR ")})`;
};
