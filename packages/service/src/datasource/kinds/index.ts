/**
 * The service's half of every data-source kind, keyed by the contract's ids: closed by
 * `satisfies`, so a kind the contract declares has its server here, with `ddl` exactly when its
 * declaration has the capability and the connect members exactly when people connect it.
 */
import type {
  ConnectableKindId,
  DATA_SOURCE_KINDS,
  DataSourceKindId,
} from "@repo/contract/data-source/kinds";

import type { ConnectableKindMembers, DataSourceKindServer } from "./kind-server";
import { managedKindServer } from "./managed";
import { postgresKindServer } from "./postgres";

type DdlOf<K extends DataSourceKindId> = (typeof DATA_SOURCE_KINDS)[K]["capabilities"]["ddl"];

type KindServerOf<K extends DataSourceKindId> = DataSourceKindServer<DdlOf<K>> &
  (K extends ConnectableKindId ? ConnectableKindMembers : unknown);

export const DATA_SOURCE_KIND_SERVERS = {
  managed: managedKindServer,
  postgres: postgresKindServer,
} satisfies { [K in DataSourceKindId]: KindServerOf<K> };

export const kindServerOf = <K extends DataSourceKindId>(kind: K) => DATA_SOURCE_KIND_SERVERS[kind];
