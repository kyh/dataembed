import { z } from "zod";

import type {
  AccessMode,
  ConnectionInput,
  CreateDataSourceInput,
  DataSource,
  SslMode,
} from "@repo/contract/data-source/data-source-schema";
import {
  connectionInput,
  createDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";

/** A connection as the form holds it: every field as typed. */
export interface ConnectionDraft {
  accessMode: AccessMode;
  database: string;
  host: string;
  name: string;
  password: string;
  port: string;
  schemas: string;
  sslMode: SslMode;
  username: string;
}

export const EMPTY_CONNECTION: ConnectionDraft = {
  accessMode: "read_only",
  database: "",
  host: "",
  name: "",
  password: "",
  port: "5432",
  schemas: "public",
  sslMode: "verify-full",
  username: "",
};

/** A stored source as an editable draft; the password is write-only, so it starts blank. */
export const draftOfSource = (source: DataSource): ConnectionDraft => ({
  accessMode: source.accessMode,
  database: source.database ?? "",
  host: source.host ?? "",
  name: source.name,
  password: "",
  port: String(source.port ?? 5432),
  schemas: source.schemas.join(", "),
  sslMode: source.sslMode ?? EMPTY_CONNECTION.sslMode,
  username: source.username ?? "",
});

/** What is wrong with each field, by the field it is shown under. */
export type ConnectionErrors = Partial<Record<keyof ConnectionDraft, string>>;

const draftFieldSchema = z.enum([
  "accessMode",
  "database",
  "host",
  "name",
  "password",
  "port",
  "schemas",
  "sslMode",
  "username",
]);

/**
 * What a field takes, said when the contract refuses what it holds. The host's own messages
 * (`hostSchema`) already say what is wrong with it, so they are shown as they are.
 */
const FIELD_RULES: Partial<Record<keyof ConnectionDraft, string>> = {
  database: "Enter the database name, at most 63 characters.",
  name: "Give the connection a name, at most 80 characters.",
  password: "The password is at most 1000 characters.",
  port: "The port is a number from 1 to 65535.",
  schemas: "List 1 to 20 schemas, separated by commas, each at most 63 characters.",
  username: "Enter the user, at most 63 characters.",
};

/** The draft as the contract's connection inputs take it. */
const inputOf = (draft: ConnectionDraft) => ({
  accessMode: draft.accessMode,
  database: draft.database,
  host: draft.host,
  name: draft.name,
  password: draft.password,
  port: Number(draft.port),
  schemas: draft.schemas
    .split(",")
    .map((schema) => schema.trim())
    .filter((schema) => schema !== ""),
  sslMode: draft.sslMode,
  username: draft.username,
});

/** The contract's issues as field errors: the first problem of each field. */
const errorsOf = (issues: readonly z.core.$ZodIssue[]): ConnectionErrors => {
  const errors: ConnectionErrors = {};
  for (const issue of issues) {
    const field = draftFieldSchema.safeParse(issue.path[0]).data;
    if (field !== undefined && errors[field] === undefined) {
      errors[field] = FIELD_RULES[field] ?? issue.message;
    }
  }
  return errors;
};

/**
 * The connection details to test, checked by the contract's `connectionInput` (trimmed, as the
 * service stores them), or what is wrong with each field.
 */
export const connectionOf = (
  draft: ConnectionDraft,
):
  | { connection: ConnectionInput; errors: null }
  | { connection: null; errors: ConnectionErrors } => {
  const parsed = connectionInput.safeParse(inputOf(draft));
  return parsed.success
    ? { connection: parsed.data, errors: null }
    : { connection: null, errors: errorsOf(parsed.error.issues) };
};

/** The connection details with the source's name, to save (`createDataSourceInput`). */
export const namedConnectionOf = (
  draft: ConnectionDraft,
):
  | { connection: CreateDataSourceInput; errors: null }
  | { connection: null; errors: ConnectionErrors } => {
  const parsed = createDataSourceInput.safeParse(inputOf(draft));
  return parsed.success
    ? { connection: parsed.data, errors: null }
    : { connection: null, errors: errorsOf(parsed.error.issues) };
};
