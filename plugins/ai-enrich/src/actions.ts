import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ActionDefinition,
  ActionOutcome,
  PluginContext,
  ResolvedTarget,
} from "@repo/plugin-sdk/server";

import { AI_ATTRIBUTE_TYPE, aiConfigOf } from "./config";
import type { FillScope } from "./fill/compute-cell";
import { cellsOf, fillCells, queuedWrites } from "./fill/fill-cells";
import type { FillJobInput } from "./fill/job";
import { FILL_JOB_ID } from "./fill/job";
import { resolveFillScope } from "./fill/scope";

/** Up to this many cells are computed inside the request, so one cell answers immediately. */
const INLINE_CELL_LIMIT = 3;

const notCancellable = () => Promise.resolve(false);

const countOf = (count: number, object: CrmObject): string =>
  `${count} ${(count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}`;

/** Computes a handful of cells in the request itself and reports how it went. */
const fillInline = async (
  scope: FillScope,
  attributes: readonly Attribute[],
  recordIds: readonly string[],
): Promise<ActionOutcome> => {
  const cells = cellsOf(
    recordIds,
    attributes.map((attribute) => attribute.id),
  );
  const outcome = await fillCells({ cells, isCancelled: notCancellable, scope });
  const message =
    outcome.failed > 0
      ? `Filled ${outcome.filled} of ${cells.length}; ${outcome.failed} failed: ${outcome.firstError ?? "unknown error"}`
      : `Filled ${outcome.filled} of ${cells.length}.`;
  return { data: { failed: outcome.failed, filled: outcome.filled }, kind: "result", message };
};

/** Marks the cells queued (instant feedback in the grid) and starts a fill run for them. */
const queueCells = async (options: {
  attributes: readonly Attribute[];
  ctx: PluginContext;
  object: CrmObject;
  recordIds: string[];
  title: string;
}): Promise<ActionOutcome> => {
  const { ctx, object, recordIds, title } = options;
  const attributeIds = options.attributes.map((attribute) => attribute.id);
  await ctx.records.setCells({
    cells: queuedWrites(cellsOf(recordIds, attributeIds)),
    object: object.id,
  });
  const input: FillJobInput = { attributeIds, object: object.id, onlyEmpty: false, recordIds };
  const run = await ctx.runs.start({ input, jobId: FILL_JOB_ID, objectId: object.id, title });
  return { kind: "run", run };
};

/** Inline for a few cells, a background run for more. Checks AI before touching any cell. */
const runCells = async (options: {
  attributes: readonly Attribute[];
  ctx: PluginContext;
  object: CrmObject;
  recordIds: string[];
  title: string;
}): Promise<ActionOutcome> => {
  const { attributes, ctx, object, recordIds } = options;
  const resolved = await resolveFillScope(ctx, object.id);
  if (!resolved.ok) {
    return { kind: "result", message: resolved.error };
  }
  if (recordIds.length * attributes.length <= INLINE_CELL_LIMIT) {
    return fillInline(resolved.scope, attributes, recordIds);
  }
  return queueCells(options);
};

/** The target's attribute when it is an AI attribute with a valid config. */
const targetAiAttribute = (target: ResolvedTarget): Attribute | null =>
  target.attribute && aiConfigOf(target.attribute) ? target.attribute : null;

const noInput = z.object({});

export const runCellsAction: ActionDefinition<typeof noInput> = {
  attributeTypes: [AI_ATTRIBUTE_TYPE],
  description:
    "Computes (or recomputes) one AI attribute for the given records; pass the attribute and record ids as the target. Up to 3 cells finish inline; more run in the background.",
  execute: ({ ctx, target }) => {
    const attribute = targetAiAttribute(target);
    const { object, recordIds } = target;
    if (!object || !attribute) {
      return Promise.resolve({
        kind: "result",
        message: "Choose an AI attribute with a prompt to run.",
      });
    }
    if (recordIds.length === 0) {
      return Promise.resolve({ kind: "result", message: "Choose the records to run it for." });
    }
    return runCells({
      attributes: [attribute],
      ctx,
      object,
      recordIds,
      title: `Fill ${attribute.label} for ${countOf(recordIds.length, object)}`,
    });
  },
  icon: "sparkles",
  id: "run-cells",
  input: noInput,
  target: "records",
  title: "Run AI cells",
};

export const enrichRecordsAction: ActionDefinition<typeof noInput> = {
  description:
    "Computes every AI attribute of the object for the given records, recomputing existing values. Runs in the background unless only a few cells are involved.",
  execute: ({ ctx, target }) => {
    const { object, recordIds } = target;
    const attributes = target.attributes.filter((attribute) => aiConfigOf(attribute) !== null);
    if (!object || recordIds.length === 0) {
      return Promise.resolve({ kind: "result", message: "Choose the records to enrich." });
    }
    if (attributes.length === 0) {
      return Promise.resolve({
        kind: "result",
        message: `${object.labelPlural} has no AI attributes yet. Add one with the AI field type.`,
      });
    }
    return runCells({
      attributes,
      ctx,
      object,
      recordIds,
      title: `Enrich ${countOf(recordIds.length, object)}`,
    });
  },
  icon: "wand-sparkles",
  id: "enrich-records",
  input: noInput,
  target: "records",
  title: "Enrich with AI",
};

export const runColumnInput = z.object({
  onlyEmpty: z
    .boolean()
    .default(true)
    .describe("Only fill cells without a value (default). False recomputes every record."),
});

export const runColumnAction: ActionDefinition<typeof runColumnInput> = {
  attributeTypes: [AI_ATTRIBUTE_TYPE],
  description:
    "Fills an AI attribute for every record of the object in the background, by default only where it has no value yet.",
  execute: async ({ ctx, input, target }) => {
    const attribute = targetAiAttribute(target);
    const { object } = target;
    if (!object || !attribute) {
      return { kind: "result", message: "Choose an AI attribute with a prompt to run." };
    }
    const resolved = await resolveFillScope(ctx, object.id);
    if (!resolved.ok) {
      return { kind: "result", message: resolved.error };
    }
    const jobInput: FillJobInput = {
      attributeIds: [attribute.id],
      object: object.id,
      onlyEmpty: input.onlyEmpty,
      recordIds: null,
    };
    const run = await ctx.runs.start({
      input: jobInput,
      jobId: FILL_JOB_ID,
      objectId: object.id,
      title: input.onlyEmpty
        ? `Fill empty ${attribute.label} cells`
        : `Recompute ${attribute.label}`,
    });
    return { kind: "run", run };
  },
  icon: "list-restart",
  id: "run-column",
  input: runColumnInput,
  target: "attribute",
  title: "Fill AI column",
};
