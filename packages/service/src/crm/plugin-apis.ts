/**
 * The record and object services in the shapes the plugin SDK declares (`ctx.records`,
 * `ctx.objects`). The plugin runtime builds these per context, so plugins write through exactly
 * the code path — and the authorization — the API uses.
 */
import type { WriteWarning } from "@repo/contract/record/record-schema";
import type { ObjectsApi, RecordsApi } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { createAttribute } from "./attributes";
import { getObject, listObjects } from "./objects";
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

export interface RecordsApiOptions {
  /**
   * Called when a write saved its change with a note on its bookkeeping (its activity and some
   * field values still being recorded, or values a delete at the same time dropped): the SDK's
   * results stay records, so the plugin runtime logs it to the run.
   */
  onWarning?: (warning: WriteWarning) => void;
}

export const createRecordsApi = (
  workspace: WorkspaceContext,
  { onWarning }: RecordsApiOptions = {},
): RecordsApi => ({
  create: async (options) => {
    const {
      records: [record],
      warning,
    } = await createRecords(workspace, {
      object: options.object,
      records: [{ values: options.values }],
    });
    if (warning) {
      onWarning?.(warning);
    }
    if (!record) {
      throw new Error("Creating the record returned nothing.");
    }
    return record;
  },
  get: (options) =>
    orNull(async () => {
      const { record } = await getRecord(workspace, options);
      return record;
    }),
  getMany: (options) => getRecords(workspace, options),
  list: (options) => listRecords(workspace, options),
  setCells: (options) => setRecordCells(workspace, options),
  update: async (options) => {
    const { record, warning } = await updateRecord(workspace, options);
    if (warning) {
      onWarning?.(warning);
    }
    return record;
  },
});

export const createObjectsApi = (workspace: WorkspaceContext): ObjectsApi => ({
  createAttribute: async (input) => {
    const { attribute } = await createAttribute(workspace, input);
    return attribute;
  },
  get: (ref) =>
    orNull(async () => {
      const { attributes, object } = await getObject(workspace, ref);
      return { attributes, object };
    }),
  list: async () => {
    const { objects } = await listObjects(workspace);
    return objects;
  },
});
