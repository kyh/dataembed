/**
 * The workspace database: the data source every workspace is made with. A plugin that is only a
 * manifest (O12): the kind's server half is the service's, its UI the generic data-source pages.
 */
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  contributes: {},
  description:
    "Built into every workspace: a schema in dataembed's own Postgres, where objects you create get real tables.",
  icon: "database",
  id: "managed-source",
  name: "Workspace database",
  tier: "core",
});
