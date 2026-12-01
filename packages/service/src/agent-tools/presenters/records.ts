import { call, ORPCError } from "@orpc/server";
import type { WorkspaceInput } from "@repo/contract/base";
import { fieldErrorData } from "@repo/contract/error-data";
import type { Field } from "@repo/contract/field/field-schema";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import { importRecordsInput, importRefusedData } from "@repo/contract/record/import-schema";
import type { CrmRecord, ListRecordsInput } from "@repo/contract/record/record-schema";
import {
  createRecordsInput,
  getRecordInput,
  listRecordsInput,
  recordRefInput,
  searchRecordsInput,
  updateRecordsInput,
} from "@repo/contract/record/record-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { recordHref } from "@repo/contract/workspace/workspace-paths";

import { resolveField, resolveFields } from "../../object/metadata.ts";
import type { ORPCContext } from "../../orpc-context.ts";
import { appRouter } from "../../root-router.ts";
import {
  compactRecord,
  LIST_TEXT_LIMIT,
  recordLabel,
  recordUrl,
  referenceValue,
} from "../compact.ts";
import type { ObjectIndex } from "../object-index.ts";
import { objectSlugs, openObjectIndex } from "../object-index.ts";
import type { CheckedInput, PresenterCall, PresenterLinks, Presenters } from "./presenter.ts";
import { agentLimit, answerWithIndex, presenter } from "./presenter.ts";

const MAX_WRITE_ENTRIES = 100;

const writtenRecords = (
  index: ObjectIndex,
  records: readonly CrmRecord[],
  links: PresenterLinks,
) => {
  const [only] = records;

  if (only && records.length === 1) {
    return {
      object: index.object.slug,
      record: compactRecord(index, only, {
        links,
        referenceLabels: {},
        textLimit: LIST_TEXT_LIMIT,
      }),
    };
  }

  const listed = records.slice(0, MAX_WRITE_ENTRIES);

  const presented: JsonObject = {
    count: records.length,
    object: index.object.slug,
    records: listed.map((record) => ({
      id: record.id,
      label: recordLabel(index.labelField?.id ?? null, record),
      url: recordUrl(links, index.object, record.id),
    })),
  };

  if (records.length > listed.length) {
    presented.more = `${records.length - listed.length} more records were saved too.`;
  }

  return presented;
};

const listedFields = (index: ObjectIndex, refs: readonly string[] | undefined) =>
  refs ? resolveFields(index.object.labelPlural, index.fields, refs) : undefined;

const presentRecordList = async (
  input: ListRecordsInput & WorkspaceInput,
  { context, links }: PresenterCall,
) => {
  const { index, result: page } = await answerWithIndex(
    call(appRouter.records.list, input, { context }),
    links,
    input.object,
  );

  const shown: readonly Field[] | undefined = listedFields(index, input.fields);

  return {
    nextCursor: page.nextCursor,
    object: index.object.slug,
    records: page.records.map((row) =>
      compactRecord(index, row, {
        fields: shown,
        links,
        referenceLabels: page.referenceLabels,
        textLimit: LIST_TEXT_LIMIT,
      }),
    ),
    total: page.total,
  };
};

const presentRecord = async (
  input: CheckedInput<typeof getRecordInput>,
  { context, links }: PresenterCall,
) => {
  const {
    index,
    result: { record, referenceLabels },
  } = await answerWithIndex(call(appRouter.records.get, input, { context }), links, input.object);

  const presented = compactRecord(index, record, {
    fields: listedFields(index, input.fields),
    links,
    referenceLabels,
    textLimit: null,
  });

  return { object: index.object.slug, record: presented };
};

const presentRelated = async (
  input: CheckedInput<typeof recordRefInput>,
  { context, links }: PresenterCall,
) => {
  const { related } = await call(appRouter.records.related, input, { context });

  return {
    related: related.map((group) => ({
      object: group.object.slug,
      records: group.records.map((row) => ({
        id: row.id,
        label: recordLabel(group.object.labelFieldId, row),
        url: recordUrl(links, group.object, row.id),
      })),
      total: group.total,
      via: group.field.slug,
    })),
  };
};

const presentSearch = async (
  input: CheckedInput<typeof searchRecordsInput>,
  { context, links }: PresenterCall,
) => {
  const found = await call(appRouter.records.search, input, { context });

  return {
    ...found,
    results: found.results.map((result) => ({
      ...result,
      url: `${links.origin}${recordHref(links.workspace, result.object, result.id)}`,
    })),
  };
};

const uniqueNames = (names: readonly string[]) => {
  const taken = new Map<string, number>();

  return names.map((name) => {
    const count = (taken.get(name) ?? 0) + 1;
    taken.set(name, count);

    return count === 1 ? name : `${name}_${count}`;
  });
};

const presentAggregate = async (
  input: CheckedInput<typeof aggregateRecordsInput>,
  { context, links }: PresenterCall,
) => {
  const { index, result } = await answerWithIndex(
    call(appRouter.records.aggregate, input, { context }),
    links,
    input.object,
  );

  const fieldOf = (ref: string) => resolveField(index.object.labelPlural, index.fields, ref);

  const groupings = input.groupBy.map((grouping) => fieldOf(grouping.field));

  const names = uniqueNames([
    ...input.groupBy.map((grouping, at) => {
      const slug = groupings[at]?.slug ?? grouping.field;

      return grouping.bucket ? `${slug}_${grouping.bucket}` : slug;
    }),
    ...input.measures.map((measure) =>
      measure.fn === "count" ? "count" : `${measure.fn}_${fieldOf(measure.field).slug}`,
    ),
  ]);

  return {
    groups: result.groups.map((group) => {
      const keys = group.keys.map((key, at) => {
        const field = groupings[at];

        return field?.type === "record_reference" && key !== null
          ? referenceValue(field, key, result.referenceLabels)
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

const writeRecords = async <TResult>(
  { object, workspaceId }: { object: string; workspaceId: string },
  write: () => Promise<TResult>,
) => {
  try {
    return await write();
  } catch (error) {
    if (!(error instanceof ORPCError) || error.code !== "BAD_REQUEST") {
      throw error;
    }

    const refused = fieldErrorData.safeParse(error.data);

    if (!refused.success) {
      throw error;
    }

    const index = await openObjectIndex(workspaceId, object);

    const reference = index.fields.find(
      (field) => field.id === refused.data.fieldId && field.type === "record_reference",
    );

    const targetId = reference?.config.reference?.targetObjectId;

    if (!reference || targetId === undefined || targetId === "") {
      throw error;
    }

    const slugs = await objectSlugs(workspaceId);
    const target = slugs.get(targetId) ?? targetId;
    throw new ORPCError("BAD_REQUEST", {
      cause: error,
      data: refused.data,
      message: `${error.message} ${reference.label} takes the id of a record of ${target}: records_search with object "${target}" finds it by name.`,
    });
  }
};

const presentWrite = async (
  object: string,
  { context, links }: PresenterCall,
  write: (
    context: ORPCContext,
  ) => Promise<{ activityIds: readonly string[]; records: readonly CrmRecord[] }>,
) => {
  const {
    index,
    result: { activityIds, records },
  } = await answerWithIndex(
    writeRecords({ object, workspaceId: links.workspaceId }, async () => await write(context)),
    links,
    object,
  );

  return { ...writtenRecords(index, records, links), activityIds: [...activityIds] };
};

const presentCreated = async (
  input: CheckedInput<typeof createRecordsInput>,
  presenterCall: PresenterCall,
) =>
  await presentWrite(
    input.object,
    presenterCall,
    async (context) => await call(appRouter.records.create, input, { context }),
  );

const presentUpdated = async (
  input: CheckedInput<typeof updateRecordsInput>,
  presenterCall: PresenterCall,
) =>
  await presentWrite(
    input.object,
    presenterCall,
    async (context) => await call(appRouter.records.update, input, { context }),
  );

const numberRefusedRow = async <TResult>(answer: Promise<TResult>) => {
  try {
    return await answer;
  } catch (error) {
    const refused = error instanceof ORPCError ? importRefusedData.safeParse(error.data) : null;

    if (!(error instanceof ORPCError) || refused?.success !== true) {
      throw error;
    }

    throw new ORPCError("BAD_REQUEST", {
      cause: error,
      data: refused.data,
      message: `Row ${refused.data.index + 1}: ${error.message}`,
    });
  }
};

const presentImport = async (
  input: CheckedInput<typeof importRecordsInput>,
  { context, links }: PresenterCall,
) => {
  const { index, result } = await answerWithIndex(
    writeRecords(
      { object: input.object, workspaceId: links.workspaceId },
      async () => await numberRefusedRow(call(appRouter.records.import, input, { context })),
    ),
    links,
    input.object,
  );

  const object = index.object.slug;

  if (!result.dryRun) {
    return { ...result, activityIds: [...result.activityIds], object };
  }

  return {
    ...result,
    failures: result.failures.map(({ fieldId, index: at, message }) => {
      const failure: JsonObject =
        fieldId === null
          ? { message, row: at + 1 }
          : { field: index.slugs.get(fieldId) ?? fieldId, message, row: at + 1 };

      return failure;
    }),
    object,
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
  "records.search": presenter(searchRecordsInput, presentSearch),
  "records.update": presenter(updateRecordsInput, presentUpdated),
} satisfies Presenters;
