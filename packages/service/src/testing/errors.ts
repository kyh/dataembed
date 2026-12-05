import assert from "node:assert/strict";

import { refusalReasonOf } from "@repo/contract/error-data";
import type { PgTable } from "drizzle-orm/pg-core";
import { getTableConfig } from "drizzle-orm/pg-core";
import postgres from "postgres";

import { causesOf } from "../postgres/driver-error.ts";

/** `message`, when given, is matched (a RegExp) or exact (a string). */
export const hasCode = (code: string, message?: RegExp | string) => (error: Error) =>
  "code" in error &&
  error.code === code &&
  (message === undefined ||
    (message instanceof RegExp ? message.test(error.message) : error.message === message));

export const tableChanged = (message?: RegExp | string) => (error: Error) =>
  hasCode("PRECONDITION_FAILED", message)(error) && refusalReasonOf(error) === "table-changed";

export const listChanged = (message?: RegExp | string) => (error: Error) =>
  hasCode("BAD_REQUEST", message)(error) && refusalReasonOf(error) === "list-changed";

export const mayHaveSaved = (message?: RegExp | string) => (error: Error) =>
  hasCode("BAD_GATEWAY", message)(error) && refusalReasonOf(error) === "may-have-saved";

/** A row a CHECK of our own database refused: the named one, when a name is given. */
export const violatesCheck = (constraint?: string) => (error: Error) =>
  causesOf(error).some(
    (cause) =>
      cause instanceof postgres.PostgresError &&
      cause.code === "23514" &&
      (constraint === undefined || cause.constraint_name === constraint),
  );

/** A row a unique index of our own database refused. */
export const violatesUnique = (error: Error) =>
  causesOf(error).some(
    (cause) => cause instanceof postgres.PostgresError && cause.code === "23505",
  );

/** The name of `table`'s `<table>_<purpose>_check`, which must exist. */
export const checkNameOf = (table: PgTable, purpose: string) => {
  const { checks, name } = getTableConfig(table);
  const check = checks.find((each) => each.name === `${name}_${purpose}_check`);
  assert.ok(check, `${name} has no ${purpose} check`);

  return check.name;
};
