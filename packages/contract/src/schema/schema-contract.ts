import { openapi } from "@orpc/openapi";

import type { InvalidationTarget } from "../access.ts";
import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import { SCHEMA_READS } from "../object/object-contract.ts";
import { schemaAlterInput, schemaAlterResultSchema } from "./schema-alter-schema.ts";
import {
  changeSchemaInput,
  schemaChangeResultSchema,
  schemaPreviewSchema,
} from "./schema-change-schema.ts";

const SCHEMA_CHANGE_READS = [
  "activity",
  "dataSources",
  ...SCHEMA_READS,
  "actions.list",
  "workspaces.get",
] as const satisfies readonly InvalidationTarget[];

export const schemaContract = {
  alter: workspaceBase
    .meta(
      openapi({
        description:
          "Changes an object's table in a data source that allows schema changes: drop, rename or retype columns, their nullability and default; drop or rename the table; create and drop indexes; add and drop foreign keys, unique and check constraints; add or rename an enum's values; enable or disable a trigger or row-level security. All ops run in one transaction, then the source is read again. Nothing undoes it: show the user schema_preview_alter's SQL first.",
        summary: "Alter a table",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: SCHEMA_CHANGE_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(schemaAlterInput)
    .output(schemaAlterResultSchema),

  change: workspaceBase
    .meta(
      openapi({
        description:
          "Adds columns to an object's table, or creates a table, in its data source (whose access must allow schema changes), then reads the source again: each column becomes a field of its type, a new table an object with its default view. Nothing undoes it: show the user schema_preview's SQL first. A failure saying its SQL ran means it stands: don't repeat it; a sync adds its fields.",
        summary: "Change a data source's schema",
      }),
      access({
        callers: "agents",
        invalidates: SCHEMA_CHANGE_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(changeSchemaInput)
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
    .input(changeSchemaInput)
    .output(schemaPreviewSchema),

  previewAlter: workspaceBase
    .meta(
      openapi({
        description:
          "The SQL schema_alter would run for the same input, in order, without running it; refusal says why it would be refused now, else null.",
        summary: "Preview a table change",
      }),
      access(AGENT_READ),
    )
    .input(schemaAlterInput)
    .output(schemaPreviewSchema),
};
