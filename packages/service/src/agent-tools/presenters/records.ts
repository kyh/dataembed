/** The records tools' presenters: values by attribute slug, links, writes kept small. */
import type { WorkspaceInput } from "@repo/contract/base";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { attributeErrorData } from "@repo/contract/error-data";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import { importRecordsInput, importRefusedData } from "@repo/contract/record/import-schema";
import type { ListRecordsInput } from "@repo/contract/record/record-schema";
import {
  createRecordsInput,
  getRecordInput,
  listRecordsInput,
  recordRefInput,
  updateRecordInput,
  updateRecordsInput,
} from "@repo/contract/record/record-schema";
import { call, ORPCError } from "@orpc/server";

import { resolveAttribute, resolveAttributes } from "../../crm/metadata";
import type { ORPCContext } from "../../orpc-context";
import { appRouter } from "../../root-router";
import {
  compactRecord,
  compactWritten,
  LIST_TEXT_LIMIT,
  recordLabel,
  recordUrl,
  referenceValue,
} from "../compact";
import type { ObjectIndex } from "../object-index";
import { objectSlugs, openObjectIndex } from "../object-index";
import type { CheckedInput, PresenterCall, Presenters, PresentView } from "./presenter";
import { agentLimit, answerWithIndex, presenter } from "./presenter";

/** A multi-record write lists at most this many records. */
const MAX_WRITE_ENTRIES = 100;

/**
 * Records a write saved, for a model. One record comes back whole (`compactWritten`); several as
 * `{ id, label, url }` each, at most `MAX_WRITE_ENTRIES` of them with a count of the rest.
 */
const writtenRecords = (
  index: ObjectIndex,
  records: readonly RecordRow[],
  view: PresentView,
): JsonObject => {
  const [only] = records;
  if (only && records.length === 1) {
    return { object: index.object.slug, record: compactWritten(index, only, view) };
  }
  const listed = records.slice(0, MAX_WRITE_ENTRIES);
  const presented: JsonObject = {
    count: records.length,
    object: index.object.slug,
    records: listed.map((record): JsonObject => ({
      id: record.id,
      label: recordLabel(index.labelAttribute?.id ?? null, record),
      url: recordUrl(view, index.object, record.id),
    })),
  };
  if (records.length > listed.length) {
    presented.more = `${records.length - listed.length} more records were saved too.`;
  }
  return presented;
};

const listedAttributes = (index: ObjectIndex, refs: readonly string[] | undefined) =>
  refs ? resolveAttributes(index.object.labelPlural, index.attributes, refs) : undefined;

const presentRecordList = async (
  input: ListRecordsInput & WorkspaceInput,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const { index, result: page } = await answerWithIndex(
    call(appRouter.records.list, input, { context }),
    view,
    input.object,
  );
  const shown: readonly Attribute[] | undefined = listedAttributes(index, input.attributeIds);
  return {
    nextCursor: page.nextCursor,
    object: index.object.slug,
    records: page.rows.map((row) =>
      compactRecord(index, row, {
        attributes: shown,
        links: view,
        referenceLabels: page.referenceLabels,
        textLimit: LIST_TEXT_LIMIT,
      }),
    ),
    total: page.total === null ? null : { ...page.total },
  };
};

const presentRecord = async (
  input: CheckedInput<typeof getRecordInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const {
    index,
    result: { record, referenceLabels },
  } = await answerWithIndex(call(appRouter.records.get, input, { context }), view, input.object);
  // The attributes asked for, or every visible one.
  const shown =
    listedAttributes(index, input.attributeIds) ??
    index.attributes.filter((attribute) => !attribute.isHidden);
  const presented = compactRecord(index, record, {
    attributes: shown,
    links: view,
    referenceLabels,
    textLimit: null,
  });
  return { object: index.object.slug, record: presented };
};

const presentRelated = async (
  input: CheckedInput<typeof recordRefInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const { related } = await call(appRouter.records.related, input, { context });
  return {
    related: related.map((group) => ({
      object: group.object.slug,
      records: group.rows.map((row) => ({
        id: row.id,
        label: recordLabel(group.object.labelAttributeId, row),
        url: recordUrl(view, group.object, row.id),
      })),
      total: group.total,
      via: group.attribute.slug,
    })),
  };
};

/** `name`, or `name_2`, `name_3`… once taken: each of a group's fields keeps its own. */
const uniqueNames = (names: readonly string[]) => {
  const taken = new Map<string, number>();
  return names.map((name) => {
    const count = (taken.get(name) ?? 0) + 1;
    taken.set(name, count);
    return count === 1 ? name : `${name}_${count}`;
  });
};

/**
 * Each group as one object: its groupings by slug (a bucket's as `slug_month`; a reference's as
 * `{ id, label }`), then its measures as `count` or `fn_slug` (`sum_amount`).
 */
const presentAggregate = async (
  input: CheckedInput<typeof aggregateRecordsInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const { index, result } = await answerWithIndex(
    call(appRouter.records.aggregate, input, { context }),
    view,
    input.object,
  );
  const attributeOf = (ref: string) =>
    resolveAttribute(index.object.labelPlural, index.attributes, ref);
  const groupings = input.groupBy.map((grouping) => attributeOf(grouping.attributeId));
  const names = uniqueNames([
    ...input.groupBy.map((grouping, at) => {
      const slug = groupings[at]?.slug ?? grouping.attributeId;
      return grouping.bucket ? `${slug}_${grouping.bucket}` : slug;
    }),
    ...input.measures.map((measure) =>
      measure.fn === "count" ? "count" : `${measure.fn}_${attributeOf(measure.attributeId).slug}`,
    ),
  ]);
  return {
    groups: result.groups.map((group): JsonObject => {
      const keys = group.keys.map((key, at): JsonValue => {
        const attribute = groupings[at];
        return attribute?.type === "record_reference" && key !== null
          ? referenceValue(attribute, key, result.referenceLabels)
          : key;
      });
      return Object.fromEntries(
        [...keys, ...group.values].map((value, at) => [names[at] ?? String(at), value]),
      );
    }),
    object: index.object.slug,
    truncated: result.truncated,
  };
};

/**
 * A record write, whose refusal of a reference's value (a name where a record id belongs, the
 * usual slip) also says how to find the id.
 */
const writeRecords = async <TResult>(
  { object, organizationId }: { object: string; organizationId: string },
  write: () => Promise<TResult>,
): Promise<TResult> => {
  try {
    return await write();
  } catch (error) {
    if (!(error instanceof ORPCError) || error.code !== "BAD_REQUEST") {
      throw error;
    }
    const refused = attributeErrorData.safeParse(error.data);
    if (!refused.success) {
      throw error;
    }
    const index = await openObjectIndex(organizationId, object);
    const reference = index.attributes.find(
      (attribute) =>
        attribute.id === refused.data.attributeId && attribute.type === "record_reference",
    );
    const targetId = reference?.config.reference?.targetObjectId;
    if (!reference || !targetId) {
      throw error;
    }
    const slugs = await objectSlugs(organizationId);
    const target = slugs.get(targetId) ?? targetId;
    throw new ORPCError("BAD_REQUEST", {
      cause: error,
      data: refused.data,
      message: `${error.message} ${reference.label} takes the id of a record of ${target}: records_search with object "${target}" finds it by name.`,
    });
  }
};

/**
 * A record write of `object` (`writeRecords`), presented with the records it saved and the entries
 * it logged (`activityIds`, what activity_undo takes).
 */
const presentWrite = async (
  object: string,
  { context, view }: PresenterCall,
  write: (
    context: ORPCContext,
  ) => Promise<{ activityIds: readonly string[]; records: readonly RecordRow[] }>,
) => {
  const {
    index,
    result: { activityIds, records },
  } = await answerWithIndex(
    writeRecords({ object, organizationId: view.organizationId }, () => write(context)),
    view,
    object,
  );
  return { ...writtenRecords(index, records, view), activityIds: [...activityIds] };
};

const presentCreated = async (
  input: CheckedInput<typeof createRecordsInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, (context) =>
    call(appRouter.records.create, input, { context }),
  );

const presentUpdated = async (
  input: CheckedInput<typeof updateRecordInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, async (context) => {
    const { activityIds, record } = await call(appRouter.records.update, input, { context });
    return { activityIds, records: [record] };
  });

const presentUpdatedMany = async (
  input: CheckedInput<typeof updateRecordsInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, (context) =>
    call(appRouter.records.updateMany, input, { context }),
  );

/** A refused batch's message, naming its first failing row from 1 (`importRefusedData`). */
const numberRefusedRow = async <TResult>(answer: Promise<TResult>): Promise<TResult> => {
  try {
    return await answer;
  } catch (error) {
    const refused = error instanceof ORPCError ? importRefusedData.safeParse(error.data) : null;
    if (!(error instanceof ORPCError) || !refused?.success) {
      throw error;
    }
    throw new ORPCError("BAD_REQUEST", {
      cause: error,
      data: refused.data,
      message: `Row ${refused.data.index + 1}: ${error.message}`,
    });
  }
};

/**
 * An import's counts, and the rows that fail, numbered from 1, with their fields by slug. A
 * refused batch names its row the same way, and says how to find a reference's record id
 * (`writeRecords`).
 */
const presentImport = async (
  input: CheckedInput<typeof importRecordsInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const { index, result } = await answerWithIndex(
    writeRecords({ object: input.object, organizationId: view.organizationId }, () =>
      numberRefusedRow(call(appRouter.records.import, input, { context })),
    ),
    view,
    input.object,
  );
  const slugs = new Map(index.attributes.map((attribute) => [attribute.id, attribute.slug]));
  const { failures, ...counts } = result;
  return {
    ...counts,
    activityIds: [...counts.activityIds],
    failures: failures.map(({ attributeId, index: at, message }): JsonObject =>
      attributeId === null
        ? { message, row: at + 1 }
        : { attribute: slugs.get(attributeId) ?? attributeId, message, row: at + 1 },
    ),
    object: index.object.slug,
  };
};

export const recordPresenters = {
  "records.aggregate": presenter(aggregateRecordsInput, presentAggregate),
  "records.create": presenter(createRecordsInput, presentCreated),
  "records.get": presenter(getRecordInput, presentRecord),
  "records.import": presenter(importRecordsInput, presentImport),
  "records.list": presenter(
    listRecordsInput.extend({ limit: agentLimit(20, 50) }),
    presentRecordList,
  ),
  "records.related": presenter(recordRefInput, presentRelated),
  "records.update": presenter(updateRecordInput, presentUpdated),
  "records.updateMany": presenter(updateRecordsInput, presentUpdatedMany),
} satisfies Presenters;
