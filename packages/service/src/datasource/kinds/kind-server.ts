/**
 * What the service does with a data-source kind: how it opens a stored source, maps its column
 * types, and either (a kind people connect) tests new details and evicts a source's cached
 * instances, or (one that isn't) releases what a deleted workspace's source holds. The contract
 * declares each kind (`DATA_SOURCE_KINDS`); `./index.ts` maps every declared id to its server here.
 *
 * A kind module never reaches the network itself (the lint fences `kinds/**`): it opens through
 * the data-source layer (`../postgres/open.ts`).
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type {
  AccessMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type { ConnectionInput } from "@repo/contract/data-source/kinds";

import type { SourceHandle } from "../handle";
import type { SourceTypeMap } from "../source";

export interface OpenSourceInput {
  accessMode: AccessMode;
  /** `<dataSourceId>:<secretVersion>`: what a kind caches instances (pools) by. */
  cacheKey: string;
  /** `data_source.connection`, parsed by the kind. */
  connection: JsonObject;
  /** The opened `data_source.secrets` (`{}` when none), parsed by the kind. */
  credentials: JsonObject;
  organizationId: string;
}

/** Where a kind that owns its tables runs DDL: the schema a source's connection names. */
export interface DdlTarget {
  schemaOf: (connection: JsonObject) => string;
}

export interface DataSourceKindServer<Ddl extends boolean = boolean> {
  /** Set exactly for the kinds whose declaration has `capabilities.ddl`. */
  ddl: Ddl extends true ? DdlTarget : null;
  /** Opens a stored source; cheap per call. */
  open: (input: OpenSourceInput) => SourceHandle;
  typeMap: SourceTypeMap;
}

/** What a kind that keeps its data in our database also does. */
export interface HostedKindMembers {
  /** Its workspace is gone: drops what it holds outside our metadata (a schema). */
  release: (input: Pick<OpenSourceInput, "connection">) => Promise<void>;
}

/** What a kind people connect also does. */
export interface ConnectableKindMembers {
  /** Forgets what a source's settings opened (`cacheKey`): they changed, or it is gone. */
  evict: (cacheKey: string) => Promise<void>;
  /** Tests details before they're saved, on a one-off instance released after. */
  testConnection: (input: {
    accessMode: AccessMode;
    connection: ConnectionInput;
  }) => Promise<TestConnectionResult>;
}
