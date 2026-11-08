import { z } from "zod";

import type {
  AccessMode,
  CreateDataSourceInput,
  DataSource,
  TestConnectionInput,
} from "@repo/contract/data-source/data-source-schema";
import {
  createDataSourceInput,
  DEFAULT_ACCESS_MODE,
  testConnectionInput,
} from "@repo/contract/data-source/data-source-schema";
import type {
  PostgresConnection,
  PostgresSslMode,
} from "@repo/contract/data-source/postgres-connection";

/** A Postgres connection as the form holds it: every field as typed. */
export interface ConnectionDraft {
  accessMode: AccessMode;
  /** The CA certificate(s) as pasted; blank trusts the system's CAs. */
  ca: string;
  database: string;
  host: string;
  name: string;
  password: string;
  port: string;
  schemas: string;
  sslMode: PostgresSslMode;
  username: string;
}

export const EMPTY_CONNECTION: ConnectionDraft = {
  accessMode: DEFAULT_ACCESS_MODE,
  ca: "",
  database: "",
  host: "",
  name: "",
  password: "",
  port: "5432",
  schemas: "public",
  sslMode: "verify-full",
  username: "",
};

/** A stored source's Postgres settings, when the viewer is shown them. */
export const postgresSettingsOf = (source: DataSource): PostgresConnection | null =>
  source.connection;

/** A stored source as an editable draft; the password is write-only, so it starts blank. */
export const draftOfSource = (source: DataSource): ConnectionDraft => {
  const settings = postgresSettingsOf(source);
  return {
    accessMode: source.accessMode,
    ca: settings?.ca ?? "",
    database: settings?.database ?? "",
    host: settings?.host ?? "",
    name: source.name,
    password: "",
    port: String(settings?.port ?? 5432),
    schemas: source.schemas.join(", "),
    sslMode: settings?.sslMode ?? EMPTY_CONNECTION.sslMode,
    username: settings?.username ?? "",
  };
};

/** What is wrong with each field, by the field it is shown under. */
export type ConnectionErrors = Partial<Record<keyof ConnectionDraft, string>>;

const draftFieldSchema = z.enum([
  "accessMode",
  "ca",
  "database",
  "host",
  "name",
  "password",
  "port",
  "schemas",
  "sslMode",
  "username",
]);

/** Every field of a draft. */
export const DRAFT_FIELDS = draftFieldSchema.options;

/**
 * What a field takes, said when the contract refuses what it holds. The host's own messages
 * (`hostSchema`) already say what is wrong with it, so they are shown as they are.
 */
const FIELD_RULES: Partial<Record<keyof ConnectionDraft, string>> = {
  ca: "Paste the CA as PEM: one or more -----BEGIN CERTIFICATE----- blocks.",
  database: "Enter the database name, at most 63 characters.",
  name: "Give the connection a name, at most 80 characters.",
  password: "The password is at most 1000 characters.",
  port: "The port is a number from 1 to 65535.",
  schemas: "List 1 to 20 schemas, separated by commas, each at most 63 characters.",
  username: "Enter the user, at most 63 characters.",
};

/** The draft as the contract's inputs take it: the connection nested, a blank CA as none. */
const inputOf = (draft: ConnectionDraft) => ({
  accessMode: draft.accessMode,
  connection: {
    // A CA only means something when the certificate is verified.
    ca: draft.sslMode === "verify-full" && draft.ca.trim() !== "" ? draft.ca : null,
    database: draft.database,
    host: draft.host,
    password: draft.password,
    port: Number(draft.port),
    sslMode: draft.sslMode,
    username: draft.username,
  },
  name: draft.name,
  schemas: draft.schemas
    .split(",")
    .map((schema) => schema.trim())
    .filter((schema) => schema !== ""),
});

/** The draft field an issue is about: a connection's fields sit under `connection`. */
const fieldOf = (path: readonly PropertyKey[]) =>
  draftFieldSchema.safeParse(path[0] === "connection" ? path[1] : path[0]).data;

/** The contract's issues as field errors: the first problem of each field. */
const errorsOf = (issues: readonly z.core.$ZodIssue[]): ConnectionErrors => {
  const errors: ConnectionErrors = {};
  for (const issue of issues) {
    const field = fieldOf(issue.path);
    if (field !== undefined && errors[field] === undefined) {
      errors[field] = FIELD_RULES[field] ?? issue.message;
    }
  }
  return errors;
};

/**
 * The connection details to test, checked by the contract's `testConnectionInput` (trimmed, as
 * the service stores them), or what is wrong with each field.
 */
export const connectionOf = (
  draft: ConnectionDraft,
):
  | { connection: TestConnectionInput; errors: null }
  | { connection: null; errors: ConnectionErrors } => {
  const parsed = testConnectionInput.safeParse(inputOf(draft));
  return parsed.success
    ? { connection: parsed.data, errors: null }
    : { connection: null, errors: errorsOf(parsed.error.issues) };
};

/** The connection details with the source's name and schemas, to save. */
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
