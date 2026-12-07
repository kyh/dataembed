import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import { SOURCE_READS } from "../data-source/data-source-contract.ts";
import {
  createTableCopyInput,
  plannedCopySchema,
  tableCopyRefInput,
  tableCopySchema,
} from "./table-copy-schema.ts";

export const tableCopyContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Copies tables, or a whole schema, from one data source to another Postgres data source of the workspace (or another schema of the same): their columns, keys, indexes and the foreign keys among them, then every row, all in one transaction on the target, which must allow schema changes. Answers at once with the copy running: table_copies_get follows it. Nothing undoes it, and replace drops the target's tables of those names first: show the user table_copies_plan first.",
        summary: "Copy tables to another data source",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: [...SOURCE_READS, "activity"],
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(createTableCopyInput)
    .output(z.object({ copy: tableCopySchema })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "A table copy as it stands: running with rows copied so far per table, succeeded, failed (nothing stays) or interrupted (check the target), with why.",
        summary: "Follow a table copy",
      }),
      access(AGENT_READ),
    )
    .input(tableCopyRefInput)
    .output(z.object({ copy: tableCopySchema })),

  plan: workspaceBase
    .meta(
      openapi({
        description:
          "What table_copies_create would copy for the same input, without copying: each table, the table it becomes, whether the target has one of that name already, and why the copy would be refused now, else null.",
        summary: "Plan a table copy",
      }),
      access(AGENT_READ),
    )
    .input(createTableCopyInput)
    .output(plannedCopySchema),
};
