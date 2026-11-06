/**
 * The workspace database: the data source every workspace is made with. A plugin that is only a
 * manifest (O12): the kind's declaration is the contract's (`managedKind`), its server half the
 * service's, and nobody connects one, so it binds no UI (the generic data-source pages show it).
 */
import { managedKind } from "@repo/contract/data-source/kinds/managed";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: { dataSourceKinds: [managedKind] },
  description:
    "Built into every workspace: a schema in dataembed's own Postgres, where objects you create get real tables.",
  icon: "database",
  id: "managed-source",
  name: "Workspace database",
  tier: "core",
});
