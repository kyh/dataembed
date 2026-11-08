/** The records tools' presenters: values by attribute slug, links, writes kept small. */
import type { ActivityKind, RecordChange } from "@repo/contract/activity/activity-schema";
import type { WorkspaceInput } from "@repo/contract/base";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, Provenance, RecordRow } from "@repo/contract/crm/value-schema";
import { attributeErrorData } from "@repo/contract/error-data";
import type { ListRecordsInput, RecordEvent } from "@repo/contract/record/record-schema";
import {
  createRecordsInput,
  getRecordInput,
  listRecordsInput,
  recordEventsInput,
  recordRefInput,
  updateRecordInput,
  updateRecordsInput,
} from "@repo/contract/record/record-schema";
import { call, ORPCError } from "@orpc/server";

import { resolveAttributes } from "../../crm/metadata";
import type { ORPCContext } from "../../orpc-context";
import { appRouter } from "../../root-router";
import {
  compactRecord,
  compactWritten,
  LIST_TEXT_LIMIT,
  recordLabel,
  recordUrl,
  shortenedValue,
} from "../compact";
import type { ObjectIndex } from "../object-index";
import { objectSlugs, openObjectIndex } from "../object-index";
import type { CheckedInput, PresenterCall, Presenters, PresentView } from "./presenter";
import { agentLimit, answerWithIndex, presenter } from "./presenter";

/** A multi-record write lists at most this many records. */
const MAX_WRITE_ENTRIES = 100;

/** What a value written is based on, as a model reads it. */
const presentProvenance = ({ actor, evidence, model, reasoning, sources }: Provenance) => {
  const told: JsonObject = {};
  if (actor) {
    told.by = `${actor.name} (${actor.type})`;
  }
  if (model) {
    told.model = model;
  }
  if (sources && sources.length > 0) {
    told.sources = sources.map((source): JsonObject => {
      const ref: JsonObject = { url: source.url };
      if (source.title) {
        ref.title = source.title;
      }
      return ref;
    });
  }
  if (evidence) {
    told.evidence = evidence;
  }
  if (reasoning) {
    told.reasoning = reasoning;
  }
  return told;
};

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

/**
 * A change as a model reads it, each value cut to a list's length and named in `truncated` if
 * cut. A record's first values (a created entry's) are their `after` alone. An update's: before →
 * after, or a value the field already held (logged for its provenance) as its `after` alone,
 * marked `setAgain`; with what the value is based on (`provenance`), when the writer gave it.
 */
const presentChange = (kind: ActivityKind, change: RecordChange): JsonObject => {
  const after = shortenedValue(change.after, LIST_TEXT_LIMIT);
  const presented: JsonObject = { after: after.value };
  const truncated: JsonObject = {};
  if (after.cutFrom !== null) {
    truncated.after = after.cutFrom;
  }
  if (kind === "record_updated") {
    if (JSON.stringify(change.before) === JSON.stringify(change.after)) {
      presented.setAgain = true;
    } else {
      const before = shortenedValue(change.before, LIST_TEXT_LIMIT);
      presented.before = before.value;
      if (before.cutFrom !== null) {
        truncated.before = before.cutFrom;
      }
    }
  }
  const provenance = change.provenance ? presentProvenance(change.provenance) : {};
  if (Object.keys(provenance).length > 0) {
    presented.provenance = provenance;
  }
  if (Object.keys(truncated).length > 0) {
    presented.truncated = truncated;
  }
  return presented;
};

/** One activity entry: its note whole, its changes by attribute slug (`presentChange`). */
const presentEvent = (slugs: ReadonlyMap<string, string>, event: RecordEvent): JsonObject => {
  const presented: JsonObject = {
    actor: `${event.actor.name} (${event.actor.type})`,
    at: event.createdAt,
    kind: event.kind,
  };
  if (event.message) {
    presented.message = event.message;
  }
  if (event.changes.length > 0) {
    presented.changes = Object.fromEntries(
      event.changes.map((change) => [
        slugs.get(change.attributeId) ?? change.attributeId,
        presentChange(event.kind, change),
      ]),
    );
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

const presentEvents = async (
  input: CheckedInput<typeof recordEventsInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const {
    index: { slugs },
    result: { events },
  } = await answerWithIndex(call(appRouter.records.events, input, { context }), view, input.object);
  return { events: events.map((event) => presentEvent(slugs, event)) };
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

/** A record write of `object` (`writeRecords`), presented with the records it saved. */
const presentWrite = async (
  object: string,
  { context, view }: PresenterCall,
  write: (context: ORPCContext) => Promise<{ records: readonly RecordRow[] }>,
) => {
  const {
    index,
    result: { records },
  } = await answerWithIndex(
    writeRecords({ object, organizationId: view.organizationId }, () => write(context)),
    view,
    object,
  );
  return writtenRecords(index, records, view);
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
    const { record } = await call(appRouter.records.update, input, { context });
    return { records: [record] };
  });

const presentUpdatedMany = async (
  input: CheckedInput<typeof updateRecordsInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, (context) =>
    call(appRouter.records.updateMany, input, { context }),
  );

export const recordPresenters = {
  "records.create": presenter(createRecordsInput, presentCreated),
  "records.events": presenter(
    recordEventsInput.extend({ limit: agentLimit(20, 100) }),
    presentEvents,
  ),
  "records.get": presenter(getRecordInput, presentRecord),
  "records.list": presenter(
    listRecordsInput.extend({ limit: agentLimit(20, 50) }),
    presentRecordList,
  ),
  "records.related": presenter(recordRefInput, presentRelated),
  "records.update": presenter(updateRecordInput, presentUpdated),
  "records.updateMany": presenter(updateRecordsInput, presentUpdatedMany),
} satisfies Presenters;
