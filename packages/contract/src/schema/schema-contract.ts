import { openapi } from "@orpc/openapi";

import { access, AGENT_READ } from "../access";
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
          "Adds columns to an object's table, or creates a table, in its data source (whose access must allow schema changes), then reads the source again: each column becomes a field of its type, a new table an object with its default view. Nothing undoes it: show the user schema_preview's SQL first. A PRECONDITION_FAILED saying its SQL ran means it stands: don't repeat it; a sync adds its fields.",
        summary: "Change a data source's schema",
      }),
      access({
        callers: "agents",
        // Its sync can change any object's refusals (`writeAccess`), which decide its actions.
        invalidates: [
          "activity",
          "dataSources",
          ...SCHEMA_READS,
          "plugins.listActions",
          "workspace.get",
        ],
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
      access(AGENT_READ),
    )
    .input(schemaChangeInput)
    .output(schemaPreviewSchema),
};
