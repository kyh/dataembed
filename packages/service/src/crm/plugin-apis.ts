/**
 * The record and object services in the shapes the plugin SDK declares (`ctx.records`,
 * `ctx.objects`). The plugin runtime builds them once per context, so plugins write through
 * exactly the code path — and the authorization — the API uses.
 *
 * A context lives for one call or one job step (seconds), and a step makes many record calls on
 * one object (an AI fill marks and writes each cell), so a context loads an object's rows (the
 * object, its attributes and data source) once per ref it names: they can be that much stale,
 * and a field the plugin creates through the context drops them.
 */
import type { WriteWarning } from "@repo/contract/record/record-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { createAttribute } from "./attributes";
import { loadWorkspaceObject } from "./bootstrap";
import { toAttribute, toCrmObject } from "./dto";
import type { LoadObjectRows, ObjectSchemaRows } from "./metadata";
import { listObjects } from "./objects";
import {
  createRecords,
  getRecord,
  getRecords,
  listRecords,
  setRecordCells,
  updateRecord,
} from "./records";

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
    const loading = loadWorkspaceObject(organizationId, ref);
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

/**
 * A plugin context's `objects` and `records`, acting as `workspace`. `onWarning` hears a write
 * that saved its change with a note on its bookkeeping (its activity and some field values still
 * being recorded, or values a delete at the same time dropped): the SDK's results stay records,
 * so the plugin runtime logs it to the run.
 */
export const createPluginApis = (
  workspace: WorkspaceContext,
  onWarning: (warning: WriteWarning) => void,
): Pick<PluginContext, "objects" | "records"> => {
  const objectRows = memoizedObjectRows(workspace.organizationId);
  const { load } = objectRows;
  return {
    objects: {
      createAttribute: async (input) => {
        try {
          const { attribute } = await createAttribute(workspace, input);
          return attribute;
        } finally {
          objectRows.forget();
        }
      },
      // `getObject` without the views, which plugins don't read.
      get: (ref) =>
        orNull(async () => {
          assertScope(workspace, "schema:read");
          const { attributes, dataSource, object } = await load(ref);
          return {
            attributes: attributes.map(toAttribute),
            object: toCrmObject(object, dataSource),
          };
        }),
      list: async () => {
        const { objects } = await listObjects(workspace);
        return objects;
      },
    },
    records: {
      create: async (options) => {
        const {
          records: [record],
          warning,
        } = await createRecords(
          workspace,
          { object: options.object, records: [{ values: options.values }] },
          load,
        );
        if (warning) {
          onWarning(warning);
        }
        if (!record) {
          throw new Error("Creating the record returned nothing.");
        }
        return record;
      },
      get: (options) =>
        orNull(async () => {
          const { record } = await getRecord(workspace, options, load);
          return record;
        }),
      getMany: (options) => getRecords(workspace, options, load),
      list: (options) => listRecords(workspace, options, load),
      setCells: (options) => setRecordCells(workspace, options, load),
      update: async (options) => {
        const { record, warning } = await updateRecord(workspace, options, load);
        if (warning) {
          onWarning(warning);
        }
        return record;
      },
    },
  };
};
