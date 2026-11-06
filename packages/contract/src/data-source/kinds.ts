/**
 * The data-source kinds: the only module that lists them. Generic code reads a kind's declaration
 * here (`DATA_SOURCE_KINDS[kind]`) and never names one; each kind's settings and credentials are
 * its own module's (`kinds/*`).
 */
import { z } from "zod";

import type { JsonObject } from "../crm/value-schema";
import type { DataSourceKindDeclaration } from "./kind";
import { managedConnection, managedKind } from "./kinds/managed";
import { postgresConnection, postgresConnectionInput, postgresKind } from "./kinds/postgres";

export const DATA_SOURCE_KIND_IDS = ["managed", "postgres"] as const;
export type DataSourceKindId = (typeof DATA_SOURCE_KIND_IDS)[number];

export const DATA_SOURCE_KINDS = {
  managed: managedKind,
  postgres: postgresKind,
} as const satisfies { [K in DataSourceKindId]: DataSourceKindDeclaration<K> };

/** The kinds people connect (their declaration has `connect`). */
export type ConnectableKindId = {
  [K in DataSourceKindId]: (typeof DATA_SOURCE_KINDS)[K]["connect"] extends null ? never : K;
}[DataSourceKindId];

export const isConnectableKind = (kind: DataSourceKindId): kind is ConnectableKindId =>
  DATA_SOURCE_KINDS[kind].connect !== null;

/** The declarations of the kinds people connect, in `DATA_SOURCE_KIND_IDS` order. */
export const connectableKinds = () =>
  DATA_SOURCE_KIND_IDS.filter(isConnectableKind).map((id) => DATA_SOURCE_KINDS[id]);

/** A source's settings, with its kind: never a secret. */
export const dataSourceConnection = z.discriminatedUnion("kind", [
  managedConnection,
  postgresConnection,
]);
export type DataSourceConnection = z.output<typeof dataSourceConnection>;

/** Connection details as people give them: a connectable kind's settings and its credentials. */
export const connectionInput = z.discriminatedUnion("kind", [postgresConnectionInput]);
export type ConnectionInput = z.output<typeof connectionInput>;

/**
 * An input as stored: its settings without `kind` (`data_source.connection`) and its credentials
 * (to seal), each parsed by its kind's schema (which leaves out what isn't its own: the settings
 * never carry a credential).
 */
export const storedPartsOf = (input: ConnectionInput) => {
  const declaration = DATA_SOURCE_KINDS[input.kind];
  const connection: JsonObject = declaration.connection.omit({ kind: true }).parse(input);
  const credentials: JsonObject = declaration.connect.credentials.parse(input);
  return { connection, credentials };
};

/** A stored source's settings (`data_source.connection`) with its kind, parsed. */
export const connectionOfStored = (
  kind: DataSourceKindId,
  stored: JsonObject,
): DataSourceConnection => dataSourceConnection.parse({ ...stored, kind });
