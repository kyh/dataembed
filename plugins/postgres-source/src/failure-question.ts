import type {
  ConnectionErrorKind,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

import type { ConnectionDraft } from "./connection-draft.ts";

export const ERROR_TITLES: Record<ConnectionErrorKind, string> = {
  auth: "The user or password was rejected",
  blocked_host: "That connection isn't allowed",
  bridge_offline: "The bridge is offline",
  database_not_found: "No database by that name",
  ddl_rights: "This user can change the schema",
  needs_password: "Its computer needs the password",
  permission: "The user lacks a permission it needs",
  timeout: "The server didn't answer in time",
  tls: "The encrypted connection failed",
  unknown: "Couldn't connect",
  unreachable: "Couldn't reach the server",
};

/**
 * What the copilot is asked about a failed connection test: the failure and where the form
 * pointed, by host, port, database and sslmode only. The user and password never go.
 */
export const failureQuestion = (
  draft: Pick<ConnectionDraft, "database" | "host" | "port" | "sslMode">,
  failure: Extract<TestConnectionResult, { ok: false }>,
) =>
  [
    `Connecting a Postgres data source failed: ${ERROR_TITLES[failure.kind]}.`,
    `The error: ${failure.message}`,
    `Host ${draft.host.trim()}, port ${draft.port.trim()}, database ${draft.database.trim()}, sslmode ${draft.sslMode}.`,
    "What's likely wrong, and how do I fix it?",
  ].join("\n");
