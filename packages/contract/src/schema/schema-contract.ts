import { openapi } from "@orpc/openapi";

import { access } from "../access";
import { workspaceBase } from "../base";
import { SCHEMA_READS } from "../object/object-contract";
import {
  schemaChangeResultSchema,
  schemaChangeInput,
  schemaPreviewSchema,
} from "./schema-op-schema";

export const schemaContract = {
  change: workspaceBase
    .meta(
      openapi({
        description:
          "Adds columns to an object's table, or creates a table, in its data source (whose access must allow schema changes), then reads the source again: each column becomes a field of its type, a new table an object with its default view. Nothing undoes it: show the user schema_preview's SQL first. If it fails saying its SQL ran (PRECONDITION_FAILED), the change stands: don't make it again; its fields show once a sync finds them.",
        summary: "Change a data source's schema",
      }),
      access({
        callers: "agents",
        invalidates: ["activity", "dataSources", ...SCHEMA_READS, "workspace.get"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(schemaChangeInput)
    .output(schemaChangeResultSchema),

  preview: workspaceBase
    .meta(
      openapi({
        description:
          "The SQL schema_change would run for the same input, without running it; refusal says why it would be refused now (the data source doesn't allow schema changes), else null.",
        summary: "Preview a schema change",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(schemaChangeInput)
    .output(schemaPreviewSchema),
};
