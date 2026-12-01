import type { PluginContext } from "@repo/plugin-sdk/server";

import { listRecords } from "../record/records.ts";
import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access.ts";
import type { ActingContext } from "../workspace/workspace-context.ts";

const LIST_RECORDS = procedureAccess("records", "list");

export const createPluginApis = (workspace: ActingContext) =>
  ({
    records: {
      list: async (options) => {
        assertProcedureAccess(workspace, LIST_RECORDS);

        return await listRecords(workspace, options);
      },
    },
  }) satisfies Pick<PluginContext, "records">;
