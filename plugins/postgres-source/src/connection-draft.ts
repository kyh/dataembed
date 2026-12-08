import type {
  AccessMode,
  ConnectDataSourceInput,
  DataSource,
  TestConnectionInput,
  UpdateConnectionInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import {
  connectDataSourceInput,
  DEFAULT_ACCESS_MODE,
  testConnectionInput,
} from "@repo/contract/data-source/data-source-schema";
import { dataembedRoleSql } from "@repo/contract/data-source/dataembed-role";
import { isComputerHost } from "@repo/contract/data-source/host-kind";
import type {
  PostgresConnection,
  PostgresSslMode,
} from "@repo/contract/data-source/postgres-connection";
import type { z } from "zod";

import type { ConnectionFill } from "./connection-string.ts";

/**
 * Where the database is: in the cloud, which the server reaches itself, or on a computer, whose
 * bridge runs its statements there and signs in with the password kept on it.
 */
export type ConnectionRoute = "bridge" | "direct";

const schemasOf = (typed: string) =>
  typed
    .split(",")
    .map((schema) => schema.trim())
    .filter((schema) => schema !== "");

export interface ConnectionDraft {
  accessMode: AccessMode;
  /** The bridge's id, when `route` is bridge. */
  bridge: string;
  /** The CA certificate(s) as pasted; blank trusts the system's CAs. */
  ca: string;
  database: string;
  host: string;
  name: string;
  password: string;
  port: string;
  route: ConnectionRoute;
  schemas: string;
  sslMode: PostgresSslMode;
  username: string;
}

export const EMPTY_CONNECTION: ConnectionDraft = {
  accessMode: DEFAULT_ACCESS_MODE,
  bridge: "",
  ca: "",
  database: "",
  host: "",
  name: "",
  password: "",
  port: "5432",
  route: "direct",
  schemas: "public",
  sslMode: "verify-full",
  username: "",
};

/** Where a host is served from, as the form picks it until a person picks otherwise. */
export const routeOfHost = (host: string) =>
  (isComputerHost(host) ? "bridge" : "direct") satisfies ConnectionRoute;

/**
 * What a pasted string sets: its fields, and where its host is served from. A local host's
 * database is reached from a computer, and speaks no TLS unless the string says it does.
 */
export const routedFill = (fill: ConnectionFill) => {
  const route = routeOfHost(fill.host ?? "");

  return {
    ...fill,
    route,
    sslMode: fill.sslMode ?? (route === "bridge" ? "disable" : EMPTY_CONNECTION.sslMode),
  } satisfies Partial<ConnectionDraft>;
};

export const draftOfPasted = (fill: ConnectionFill | null) =>
  (fill === null
    ? EMPTY_CONNECTION
    : { ...EMPTY_CONNECTION, ...routedFill(fill) }) satisfies ConnectionDraft;

export const draftOfSource = (source: DataSource) => {
  const settings = source.connection;

  return {
    accessMode: source.accessMode,
    bridge: source.bridge?.id ?? "",
    ca: settings?.ca ?? "",
    database: settings?.database ?? "",
    host: settings?.host ?? "",
    name: source.name,
    password: "",
    port: String(settings?.port ?? 5432),
    route: source.bridge === null ? "direct" : "bridge",
    schemas: source.schemas.join(", "),
    sslMode: settings?.sslMode ?? EMPTY_CONNECTION.sslMode,
    username: settings?.username ?? "",
  } satisfies ConnectionDraft;
};

type ConnectionErrors = Partial<Record<keyof ConnectionDraft, string>>;

const isDraftField = (key: PropertyKey | undefined): key is keyof ConnectionDraft =>
  typeof key === "string" && Object.hasOwn(EMPTY_CONNECTION, key);

export const DRAFT_FIELDS = Object.keys(EMPTY_CONNECTION).filter(isDraftField);

const FIELD_RULES: Partial<Record<keyof ConnectionDraft, string>> = {
  bridge: "Pick the computer's bridge, or choose In the cloud.",
  ca: "Paste the CA as PEM: one or more -----BEGIN CERTIFICATE----- blocks.",
  database: "Enter the database name, at most 63 characters.",
  name: "Give the data source a name, at most 80 characters.",
  password: "The password is at most 1000 characters.",
  port: "The port is a number from 1 to 65535.",
  schemas: "List 1 to 20 schemas, separated by commas, each at most 63 characters.",
  username: "Enter the user, at most 63 characters.",
};

const inputOf = (draft: ConnectionDraft) => ({
  accessMode: draft.accessMode,
  bridge: draft.route === "bridge" ? draft.bridge : null,
  connection: {
    ca: draft.sslMode === "verify-full" && draft.ca.trim() !== "" ? draft.ca : null,
    database: draft.database,
    host: draft.host,
    password: draft.password,
    port: Number(draft.port),
    sslMode: draft.sslMode,
    username: draft.username,
  },
  name: draft.name,
  schemas: schemasOf(draft.schemas),
});

/** The SQL that makes a role the draft's connection would pass with. */
export const roleSqlOf = (draft: Pick<ConnectionDraft, "accessMode" | "database" | "schemas">) =>
  dataembedRoleSql({
    accessMode: draft.accessMode,
    database: draft.database,
    schemas: schemasOf(draft.schemas),
  });

const fieldOf = (path: readonly PropertyKey[]) => {
  const key = path[0] === "connection" ? path[1] : path[0];

  return isDraftField(key) ? key : undefined;
};

const errorsOf = (issues: readonly z.core.$ZodIssue[]) => {
  const errors: ConnectionErrors = {};

  for (const issue of issues) {
    const field = fieldOf(issue.path);

    if (field !== undefined && errors[field] === undefined) {
      errors[field] = FIELD_RULES[field] ?? issue.message;
    }
  }

  return errors;
};

type Refusal =
  | { errors: ConnectionErrors; kind: "invalid" }
  | { kind: "needsPassword"; message: string };

/** Each call is named after the contract procedure it runs: data_sources_<name> over MCP. */
export type TestPlan =
  | Refusal
  | { input: { dataSource: string }; kind: "test" }
  | { input: TestConnectionInput; kind: "testConnection" };

export type SavePlan =
  | Refusal
  | { input: ConnectDataSourceInput; kind: "connect" }
  | { input: UpdateDataSourceInput; kind: "update" }
  | { input: UpdateConnectionInput; kind: "updateConnection" };

const invalid = (error: z.ZodError) =>
  ({
    errors: errorsOf(error.issues),
    kind: "invalid",
  }) satisfies Refusal;

const needsPassword = (message: string) => ({ kind: "needsPassword", message }) satisfies Refusal;

const UNREADABLE = "The saved password can't be read anymore: enter it again.";

const sameEndpoint = (
  input: PostgresConnection,
  stored: PostgresConnection,
  bridges: { input: string | null; stored: string | null },
) =>
  bridges.input === bridges.stored &&
  Object.values({
    ca: input.sslMode === "disable" || input.ca === stored.ca,
    database: input.database === stored.database,
    host: input.host === stored.host,
    port: input.port === stored.port,
    sslMode: input.sslMode === stored.sslMode,
    username: input.username === stored.username,
  } satisfies Record<keyof PostgresConnection, boolean>).every(Boolean);

const sameSchemas = (a: readonly string[], b: readonly string[]) =>
  a.join("\u0000") === b.join("\u0000");

const storedPasswordFor = (input: TestConnectionInput, source: DataSource) => {
  if (source.health.state === "credentials_unreadable") {
    return "unreadable" satisfies "changed" | "reusable" | "unreadable";
  }

  return (
    source.connection !== null &&
    input.accessMode === source.accessMode &&
    sameEndpoint(input.connection, source.connection, {
      input: input.bridge,
      stored: source.bridge?.id ?? null,
    })
      ? "reusable"
      : "changed"
  ) satisfies "changed" | "reusable" | "unreadable";
};

/** A test needs no name; a stored source is tested as stored, or with the password typed. */
export const testPlan = (draft: ConnectionDraft, source: DataSource | null) => {
  const parsed = testConnectionInput.safeParse(inputOf(draft));

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  if (source === null || draft.route === "bridge" || draft.password !== "") {
    return { input: parsed.data, kind: "testConnection" } satisfies TestPlan;
  }

  const stored = storedPasswordFor(parsed.data, source);

  if (stored === "unreadable") {
    return needsPassword(UNREADABLE);
  }

  return (
    stored === "reusable" && sameSchemas(parsed.data.schemas, source.schemas)
      ? { input: { dataSource: source.id }, kind: "test" }
      : needsPassword("Enter the password to test the changed details.")
  ) satisfies TestPlan;
};

/**
 * An edited source saves in one call, all of it or nothing: with a typed password, a changed
 * endpoint or access through `updateConnection` (it tests them first), which saves the name and
 * schemas with them; else through `update`.
 */
export const savePlan = (draft: ConnectionDraft, source: DataSource | null) => {
  const parsed = connectDataSourceInput.safeParse(inputOf(draft));

  if (!parsed.success) {
    return invalid(parsed.error);
  }

  if (source === null) {
    return { input: parsed.data, kind: "connect" } satisfies SavePlan;
  }

  const { accessMode, bridge, connection, name, schemas } = parsed.data;
  const local = draft.route === "bridge" && storedPasswordFor(parsed.data, source) !== "reusable";

  if (draft.password !== "" || local) {
    return {
      input: { accessMode, bridge, connection, dataSource: source.id, name, schemas },
      kind: "updateConnection",
    } satisfies SavePlan;
  }

  const stored = storedPasswordFor(parsed.data, source);

  if (stored === "unreadable") {
    return needsPassword(UNREADABLE);
  }

  return (
    stored === "reusable"
      ? { input: { dataSource: source.id, name, schemas }, kind: "update" }
      : needsPassword("Enter the password to save the changed connection details or access.")
  ) satisfies SavePlan;
};
