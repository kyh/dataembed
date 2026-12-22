import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import { getRecordInput, listRecordsInput } from "@repo/contract/record/record-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";
import type { z } from "zod";

import { aggregateRecords } from "../record/record-aggregate.ts";
import { getRecord, listRecords } from "../record/record-reads.ts";
import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access.ts";
import type { PluginWorkspace } from "../workspace/workspace-context.ts";

export const createPluginApis = (workspace: PluginWorkspace) => {
  const read =
    <I, T, R>(
      name: keyof PluginContext["records"],
      schema: z.ZodType<T, I>,
      run: (caller: PluginWorkspace, input: T) => Promise<R>,
    ) =>
    async (input: I) => {
      assertProcedureAccess(workspace, procedureAccess("records", name));

      return await run(workspace, schema.parse(input));
    };

  return {
    records: {
      aggregate: read("aggregate", aggregateRecordsInput, aggregateRecords),
      get: read("get", getRecordInput, getRecord),
      list: read("list", listRecordsInput, listRecords),
    },
  } satisfies Pick<PluginContext, "records">;
};
