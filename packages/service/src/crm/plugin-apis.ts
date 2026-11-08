/**
 * The record and object services in the shapes the plugin SDK declares (`ctx.records`,
 * `ctx.objects`). The plugin runtime builds them once per context, so plugins write through
 * exactly the code path the API uses, and each call is held to the access of the procedure that
 * does the same work (`procedure-access.ts`), with the scopes of whoever started the plugin: the
 * services don't check it again.
 *
 * A context lives for one call or one job step (seconds), and a step can make many record calls
 * on one object, so a context loads an object's rows (the object, its attributes and data
 * source) once per ref it names: they can be that much stale. A field the plugin creates through
 * the context drops them.
 */
import type { PluginContext } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";
import { db } from "@repo/db/drizzle-client";

import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createAttribute } from "./attributes";
import { toAttribute, toCrmObject } from "./dto";
import type { LoadObjectRows, ObjectSchemaRows } from "./metadata";
import { loadObjectSchema } from "./metadata";
import { listObjects } from "./objects";
import { createRecords, getRecord, getRecords, listRecords, updateRecord } from "./records";

/** The procedures whose access each plugin API call is held to. */
const ACCESS = {
  createAttribute: procedureAccess("attributes", "create"),
  createRecord: procedureAccess("records", "create"),
  getObject: procedureAccess("objects", "get"),
  listObjects: procedureAccess("objects", "list"),
  listRecords: procedureAccess("records", "list"),
  /** `get` and `getMany`. */
  readRecords: procedureAccess("records", "get"),
  updateRecords: procedureAccess("records", "update"),
};

/** Resolves to null instead of throwing NOT_FOUND. */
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

/** Object rows loaded at most once per ref until `forget`; a load that failed isn't kept. */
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
  return { forget: () => loaded.clear(), load };
};

/** A plugin context's `objects` and `records`, acting as `workspace`. */
export const createPluginApis = (
  workspace: WorkspaceContext,
): Pick<PluginContext, "objects" | "records"> => {
  const objectRows = memoizedObjectRows(workspace.organizationId);
  const { load } = objectRows;
  return {
    objects: {
      createAttribute: async (input) => {
        assertProcedureAccess(workspace, ACCESS.createAttribute);
        try {
          const { attribute } = await createAttribute(workspace, input);
          return attribute;
        } finally {
          objectRows.forget();
        }
      },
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
