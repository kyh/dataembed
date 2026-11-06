/**
 * The workspace database: a schema in dataembed's own Postgres that every workspace gets as it is
 * made. Nobody connects one, so it has no credentials.
 */
import { z } from "zod";

import { defineDataSourceKind } from "../kind";

export const managedConnection = z.object({
  kind: z.literal("managed"),
  schema: z.string().min(1).max(63),
});

export const managedKind = defineDataSourceKind({
  capabilities: { ddl: true },
  connect: null,
  connection: managedConnection,
  description:
    "Built into every workspace: a schema in dataembed's own Postgres. Objects you create here get real tables in it, with real columns for their fields. It can't be disconnected.",
  icon: "database",
  id: "managed",
  title: "Workspace database",
});
