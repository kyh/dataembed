// Plugins read through exactly the code path the API uses, each call held to the access of the
// procedure doing the same work; the services don't check it again. A context lives seconds, so it
// loads an object's rows once per ref: they can be that much stale.
import type { PluginContext } from "@repo/plugin-sdk/server";
import { db } from "@repo/db/drizzle-client";

import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { LoadObjectRows, ObjectSchemaRows } from "./metadata";
import { loadObjectSchema } from "./metadata";
import { listRecords } from "./records";

const LIST_RECORDS = procedureAccess("records", "list");

const memoizedObjectRows = (organizationId: string) => {
  const loaded = new Map<string, Promise<ObjectSchemaRows>>();
  const load: LoadObjectRows = async (ref) => {
    const cached = loaded.get(ref);
    if (cached) {
      return await cached;
    }
    const loading = loadObjectSchema(db, organizationId, ref);
    loaded.set(ref, loading);
    try {
      return await loading;
    } catch (error) {
      if (loaded.get(ref) === loading) {
        loaded.delete(ref);
      }
      throw error;
    }
  };
  return load;
};

export const createPluginApis = (workspace: WorkspaceContext): Pick<PluginContext, "records"> => {
  const load = memoizedObjectRows(workspace.organizationId);
  return {
    records: {
      list: async (options) => {
        assertProcedureAccess(workspace, LIST_RECORDS);
        return await listRecords(workspace, options, load);
      },
    },
  };
};
