// Plugins write through exactly the code path the API uses, each call held to the access of the
// procedure doing the same work; the services don't check it again. A context lives seconds, so it
// loads an object's rows once per ref: they can be that much stale.
import type { PluginContext } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";

import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { toAttribute, toCrmObject } from "./dto";
import type { LoadObjectRows, ObjectSchemaRows } from "./metadata";
import { loadObjectSchema } from "./metadata";
import { listObjects } from "./objects";
import { createRecords, getRecord, getRecords, listRecords, updateRecord } from "./records";

const ACCESS = {
  createRecord: procedureAccess("records", "create"),
  getObject: procedureAccess("objects", "get"),
  listObjects: procedureAccess("objects", "list"),
  listRecords: procedureAccess("records", "list"),
  readRecords: procedureAccess("records", "get"),
  updateRecords: procedureAccess("records", "update"),
};

const orNull = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ORPCError && error.code === "NOT_FOUND") {
      return null;
    }
    throw error;
  }
};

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

export const createPluginApis = (
  workspace: WorkspaceContext,
): Pick<PluginContext, "objects" | "records"> => {
  const load = memoizedObjectRows(workspace.organizationId);
  return {
    objects: {
      // `getObject` without the views, which plugins don't read.
      get: async (ref) => {
        assertProcedureAccess(workspace, ACCESS.getObject);
        return await orNull(async () => {
          const { attributes, dataSource, object } = await load(ref);
          const projected = toCrmObject(object, dataSource);
          return {
            attributes: attributes.map((row) => toAttribute(row, projected)),
            object: projected,
          };
        });
      },
      list: async () => {
        assertProcedureAccess(workspace, ACCESS.listObjects);
        const { objects } = await listObjects(workspace);
        return objects;
      },
    },
    records: {
      create: async (options) => {
        assertProcedureAccess(workspace, ACCESS.createRecord);
        const {
          records: [record],
        } = await createRecords(
          workspace,
          { object: options.object, records: [{ values: options.values }] },
          load,
        );
        if (!record) {
          throw new Error("Creating the record returned nothing.");
        }
        return record;
      },
      get: async (options) => {
        assertProcedureAccess(workspace, ACCESS.readRecords);
        return await orNull(async () => {
          const { record } = await getRecord(workspace, options, load);
          return record;
        });
      },
      getMany: async (options) => {
        assertProcedureAccess(workspace, ACCESS.readRecords);
        return await getRecords(workspace, options, load);
      },
      list: async (options) => {
        assertProcedureAccess(workspace, ACCESS.listRecords);
        return await listRecords(workspace, options, load);
      },
      update: async (options) => {
        assertProcedureAccess(workspace, ACCESS.updateRecords);
        const { record } = await updateRecord(workspace, options, load);
        return record;
      },
    },
  };
};
