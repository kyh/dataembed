import type { PluginContext } from "@repo/plugin-sdk/server";

import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access";
import type { ActingContext } from "../workspace/workspace-context";
import { listRecords } from "../record/records";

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
