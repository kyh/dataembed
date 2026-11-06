/**
 * How the agent tools present procedure results to a model. Each presenter checks the agent's
 * input against the tool's schema (the procedure's own, with an agent page size for a few lists),
 * calls its procedure through the app router with what that made of it (so auth, scopes, roles,
 * validation and DTO projections are the router's own) and turns the DTO into compact JSON:
 * record values keyed by attribute slug (cut in lists and write results, and named as cut),
 * absolute links, runs with their log tail, invitations with their link.
 *
 * Procedures without a presenter of their own pass their result through whole (`passThrough`):
 * reads are bounded by the read limit (`MAX_READ_RESULT_CHARS`, which refuses rather than cuts),
 * writes by their input. Write presenters stay small whatever the write (at most 100 record
 * entries).
 */
import type { ProcedurePath } from "@repo/contract/agent-catalog";
import { inputSchemaOf, procedureAt } from "@repo/contract/agent-catalog";
import {
  attributeRefFieldsOfJsonSchema,
  presentAttributeRefs,
} from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, Provenance, RecordRow } from "@repo/contract/crm/value-schema";
import { presentAttributeRefs } from "@repo/contract/crm/attribute-ref";
import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import { createViewInput, updateViewInput } from "@repo/contract/crm/view-schema";
import { createApiKeyInput } from "@repo/contract/ai/ai-schema";
import { importTablesInput, introspectInput } from "@repo/contract/data-source/data-source-schema";
import { attributeErrorData } from "@repo/contract/error-data";
import type {
  IntrospectedColumn,
  IntrospectedTable,
} from "@repo/contract/data-source/data-source-schema";
import type { Layout, ResolvedSection } from "@repo/contract/layout/layout-schema";
import {
  layoutTargetInput,
  restoreLayoutInput,
  updateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { objectRefInput } from "@repo/contract/object/object-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import {
  getRunInput,
  listRunsInput,
  runActionInput,
  runIdInput,
} from "@repo/contract/plugin/plugin-schema";
import {
  createRecordsInput,
  getRecordInput,
  listRecordsInput,
  recordEventsInput,
  recordRefInput,
  updateRecordInput,
  updateRecordsInput,
} from "@repo/contract/record/record-schema";
import type {
  ListRecordsInput,
  RecordChange,
  RecordEvent,
  RecordEventKind,
  WriteWarning,
  WrittenRecord,
} from "@repo/contract/record/record-schema";
import { invitationLink, inviteInput } from "@repo/contract/workspace/workspace-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { call, getRouter, ORPCError, Procedure } from "@orpc/server";
import { z } from "zod";

import { describeAttribute } from "../crm/describe";
import { resolveAttributes } from "../crm/metadata";
import type { ORPCContext } from "../orpc-context";
import { getPluginRegistry } from "../plugins/registry";
import { appRouter } from "../root-router";
import type { RecordLinks } from "./compact";
import {
  compactRecord,
  compactValue,
  compactWarning,
  compactWritten,
  LIST_TEXT_LIMIT,
  MAX_READ_RESULT_CHARS,
  NOT_READ_BACK_NOTE,
  recordLabel,
  recordUrl,
  shortenedValue,
} from "./compact";
import { compactRun, compactRunEvent } from "./compact-run";
import type { ObjectIndex } from "./object-index";
import { objectSlugs, openObjectIndex } from "./object-index";

/**
 * Who the result is for: links point at the app's `origin`, in its `workspace` (`RecordLinks`);
 * ids-only writes for callers that can't read.
 */
export interface PresentView extends RecordLinks {
  organizationId: string;
  /** The caller holds `records:read`: a write's records come back with their values. */
  readsRecords: boolean;
}

interface PresenterCall {
  /** The router context the procedure is called with (the caller's principal). */
  context: ORPCContext;
  view: PresentView;
}

/**
 * A result as JSON for a model: its text (what MCP sends, and what the read limit measures) and
 * the value it reads as (what the copilot gets).
 */
interface PresentedJson {
  text: string;
  value: JsonValue;
}

/** A tool call: the issues of an input the tool's schema refused, or the presented result. */
type Presented =
  | { issues: readonly z.core.$ZodIssue[]; ok: false }
  | ({ ok: true } & PresentedJson);

export interface Presenter {
  /** The tool's input: the procedure's own, with a page size that fits a model's context. */
  input: z.ZodObject;
  /**
   * Checks the agent's input against `input` (the router checks what that made of it as the
   * procedure's own), calls the procedure, and presents its result.
   */
  present: (args: z.output<z.ZodObject>, call: PresenterCall) => Promise<Presented>;
}

/** The latest log lines returned with a run. */
const RUN_LOG_LINES = 20;
/** A multi-record write lists at most this many records. */
const MAX_WRITE_ENTRIES = 100;

/**
 * A list's `limit` for agents: narrower than the procedure's own, so a page fits a model's
 * context.
 */
const agentLimit = (pageDefault: number, max: number) =>
  z.number().int().min(1).max(max).default(pageDefault).describe(`Page size (at most ${max})`);

/**
 * A presenter that checks the agent's input against `input`, the one check before the router's,
 * and has `answer` call the procedure with what that made of it and present the result.
 */
const checked = <TInput extends z.ZodObject>(
  input: TInput,
  answer: (input: z.output<TInput>, call: PresenterCall) => Promise<PresentedJson>,
): Presenter => ({
  input,
  present: async (args, presenterCall) => {
    const parsed = input.safeParse(args);
    return parsed.success
      ? { ok: true, ...(await answer(parsed.data, presenterCall)) }
      : { issues: parsed.error.issues, ok: false };
  },
});

/** A presenter that turns the procedure's answer into the JSON `present` makes of it. */
const presenter = <TInput extends z.ZodObject>(
  input: TInput,
  present: (input: z.output<TInput>, call: PresenterCall) => Promise<JsonValue>,
): Presenter =>
  checked(input, async (parsed, presenterCall) => {
    const value = await present(parsed, presenterCall);
    return { text: JSON.stringify(value), value };
  });

/**
 * A value as JSON, as the HTTP API would send it (dates as ISO text, nothing undefined). What
 * `JSON.parse` returns is JSON already, so it isn't checked again.
 */
const jsonOf = <TValue>(value: TValue): PresentedJson => {
  const text = JSON.stringify(value) ?? "null";
  const json: JsonValue = JSON.parse(text);
  return { text, value: json };
};

/** Part of a presented result as JSON (`jsonOf`). */
const toJson = <TValue>(value: TValue): JsonValue => jsonOf(value).value;

/** The presenter of a procedure without one of its own: its result passes through whole. */
const passThrough = (path: ProcedurePath): Presenter => {
  const procedure = getRouter(appRouter, path);
  if (!(procedure instanceof Procedure)) {
    throw new TypeError(`No procedure at ${path.join(".")}.`);
  }
  return checked(inputSchemaOf(procedureAt(path)), async (input, { context }) =>
    jsonOf(await call(procedure, input, { context })),
  );
};

/** What a cell's value is based on, as a model reads it: everything the app's popover shows. */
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

/** What each shown cell's value came from (AI fields), by attribute slug. */
const provenanceOf = (attributes: readonly Attribute[], record: RecordRow): JsonObject => {
  const described: JsonObject = {};
  for (const attribute of attributes) {
    const provenance = record.cells[attribute.id]?.provenance;
    const told = provenance ? presentProvenance(provenance) : {};
    if (Object.keys(told).length > 0) {
      described[attribute.slug] = told;
    }
  }
  return described;
};

/**
 * Records a write saved, for a model. One record comes back whole (`compactWritten`); several as
 * `{ id, label, url }` each, at most `MAX_WRITE_ENTRIES` of them with a count of the rest.
 */
const writtenRecords = (
  index: ObjectIndex,
  records: readonly WrittenRecord[],
  warning: WriteWarning | undefined,
  view: PresentView,
): JsonObject => {
  const [only] = records;
  if (only && records.length === 1) {
    return {
      object: index.object.slug,
      record: compactWritten(index, only, { canRead: view.readsRecords, links: view }),
      ...compactWarning(index, warning),
    };
  }
  const listed = records.slice(0, MAX_WRITE_ENTRIES);
  const presented: JsonObject = {
    count: records.length,
    object: index.object.slug,
    records: listed.map((record): JsonObject =>
      view.readsRecords
        ? {
            id: record.id,
            label: record.readBack ? recordLabel(index.labelAttribute?.id ?? null, record) : null,
            url: recordUrl(view, index.object, record.id),
          }
        : { id: record.id },
    ),
    ...compactWarning(index, warning),
  };
  if (view.readsRecords && records.some((record) => !record.readBack)) {
    presented.note = NOT_READ_BACK_NOTE;
  }
  if (records.length > listed.length) {
    presented.more = `${records.length - listed.length} more records were saved too.`;
  }
  return presented;
};

/**
 * A change as a model reads it, each value cut to a list's length and named in `truncated` if
 * cut. A record's first values (a created event's) are their `after` alone. An edit's (updated
 * and enriched events, as the record's timeline shows them): before → after; a value a later edit
 * replaced before this write was recorded (the record never showed it) as its `after` alone,
 * marked `superseded`; a value the field already held as its `after` alone, marked `setAgain`.
 */
const presentChange = (kind: RecordEventKind, change: RecordChange): JsonObject => {
  const after = shortenedValue(change.after, LIST_TEXT_LIMIT);
  const presented: JsonObject = { after: after.value };
  const truncated: JsonObject = {};
  if (after.cutFrom !== null) {
    truncated.after = after.cutFrom;
  }
  if (kind === "updated" || kind === "enriched") {
    if (change.superseded === true) {
      presented.superseded = true;
    } else if (JSON.stringify(change.before) === JSON.stringify(change.after)) {
      presented.setAgain = true;
    } else {
      const before = shortenedValue(change.before, LIST_TEXT_LIMIT);
      presented.before = before.value;
      if (before.cutFrom !== null) {
        truncated.before = before.cutFrom;
      }
    }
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

/** A view's shared config with attributes named by slug, as `views_update` takes it back. */
const presentViewConfig = (config: ViewConfig, slugs: ReadonlyMap<string, string>) => {
  const slug = (attributeId: string) => slugs.get(attributeId) ?? attributeId;
  return toJson({
    columns: config.columns.map((column) => ({ ...column, attributeId: slug(column.attributeId) })),
    filter: {
      conditions: config.filter.conditions.map((condition) => ({
        attributeId: slug(condition.attributeId),
        operator: condition.operator,
        value: condition.value,
      })),
      join: config.filter.join,
    },
    rowHeight: config.rowHeight,
    sorts: config.sorts.map((sort) => ({
      attributeId: slug(sort.attributeId),
      direction: sort.direction,
    })),
  });
};

/**
 * A view as agents use it: its type (with `typeState` only when the type can't show, so it shows
 * as a table), whether it is theirs alone, its shared config and its type's options with
 * attributes by slug, and its link in the app.
 */
const presentView = (
  view: View,
  {
    links,
    object,
    slugs,
  }: { links: RecordLinks; object: Pick<CrmObject, "slug">; slugs: ReadonlyMap<string, string> },
): JsonObject => {
  const refs = getPluginRegistry().viewTypes.get(view.type)?.attributeRefs ?? new Map();
  const presented: JsonObject = {
    config: presentViewConfig(view.config, slugs),
    id: view.id,
    name: view.name,
    options: presentAttributeRefs(view.config.options[view.type] ?? {}, refs, (id) =>
      slugs.get(id),
    ),
    type: view.type,
    url: `${links.origin}${objectHref(links.workspace, object.slug)}?view=${view.id}`,
  };
  if (view.personal) {
    presented.personal = true;
  }
  if (view.typeState !== "available") {
    presented.typeState = view.typeState;
  }
  return presented;
};

/** An object with its attributes as `workspace_describe` names them and views by slug. */
const presentObject = async (
  { attributes, object, views }: ObjectWithSchema,
  presentFor: PresentView,
): Promise<JsonObject> => {
  const { organizationId } = presentFor;
  const slugsById = await objectSlugs(organizationId);
  const attributeSlugs = new Map(attributes.map((attribute) => [attribute.id, attribute.slug]));
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  return {
    attributes: attributes.map((attribute) =>
      toJson(describeAttribute(attribute, slugsById, "full")),
    ),
    object: {
      approxRecords: object.approxRows,
      canCreate: object.canInsert,
      canDelete: object.canDelete,
      canUpdate: object.canUpdate,
      description: object.description,
      icon: object.icon,
      labelAttribute: label?.slug ?? null,
      name: object.labelPlural,
      origin: object.origin,
      primaryKey: object.primaryKey,
      singular: object.labelSingular,
      slug: object.slug,
      table: `${object.sourceSchema}.${object.sourceTable}`,
    },
    views: views.map((view) =>
      presentView(view, { links: presentFor, object, slugs: attributeSlugs }),
    ),
  };
};

/** A column of an introspected table; flags only when they hold. */
const presentColumn = (column: IntrospectedColumn): JsonObject => {
  const presented: JsonObject = {
    attributeType: column.attributeType,
    name: column.name,
    sourceType: column.sourceType,
  };
  if (column.isArray) {
    presented.array = true;
  }
  if (column.isGenerated) {
    presented.generated = true;
  }
  if (!column.isNullable) {
    presented.required = true;
  }
  if (column.references) {
    const { column: target, schema, table } = column.references;
    presented.references = `${schema}.${table}.${target}`;
  }
  return presented;
};

/** A table of an introspected source: a line each, or its columns when tables were named. */
const presentTable = (table: IntrospectedTable, withColumns: boolean): JsonObject => {
  const presented: JsonObject = {
    approxRows: table.approxRows,
    imported: table.importedObjectId !== null,
    key: table.primaryKey,
    kind: table.kind,
    schema: table.schema,
    table: table.name,
  };
  if (!withColumns) {
    presented.columns = table.columns.length;
    return presented;
  }
  presented.columns = table.columns.map(presentColumn);
  presented.privileges = { ...table.privileges };
  if (table.comment) {
    presented.comment = table.comment;
  }
  return presented;
};

/**
 * Every table of a source, a line each; only their names (`schema.table`) when the lines would
 * pass the read limit, so the names `tables` takes are always there to be read.
 */
const presentTableList = (tables: readonly IntrospectedTable[]): JsonObject => {
  const lines = { tables: tables.map((table) => presentTable(table, false)) };
  if (JSON.stringify(lines).length <= MAX_READ_RESULT_CHARS) {
    return lines;
  }
  return {
    note: `${tables.length.toLocaleString("en-US")} tables: only their names fit. Pass some of them as tables to see their keys, columns and whether they are imported.`,
    tables: tables.map((table) => `${table.schema}.${table.name}`),
  };
};

const listedAttributes = (index: ObjectIndex, refs: readonly string[] | undefined) =>
  refs ? resolveAttributes(index.object.labelPlural, index.attributes, refs) : undefined;

/**
 * The procedure's answer with the index of the object it is about, read alongside the call
 * instead of after it. The index is only used once the call answered: a refused call reports its
 * own error, never the index's.
 */
const answerWithIndex = async <TResult>(
  answer: Promise<TResult>,
  { organizationId }: PresentView,
  object: string,
): Promise<{ index: ObjectIndex; result: TResult }> => {
  const [result, read] = await Promise.allSettled([
    answer,
    openObjectIndex(organizationId, object),
  ]);
  if (result.status === "rejected") {
    throw result.reason;
  }
  if (read.status === "rejected") {
    throw read.reason;
  }
  return { index: read.value, result: result.value };
};

/** A view `views_create` or `views_update` answered, presented with its object's slugs. */
const presentAnsweredView = async (
  answer: Promise<{ view: View }>,
  presentFor: PresentView,
  object: string,
): Promise<JsonValue> => {
  const { index, result } = await answerWithIndex(answer, presentFor, object);
  return {
    view: presentView(result.view, { links: presentFor, object: index.object, slugs: index.slugs }),
  };
};

const presentRecordList = async (
  input: ListRecordsInput,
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
  input: z.output<typeof getRecordInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const {
    index,
    result: { record, referenceLabels },
  } = await answerWithIndex(call(appRouter.records.get, input, { context }), view, input.object);
  // The attributes asked for, or every visible one: values and provenance alike.
  const shown =
    listedAttributes(index, input.attributeIds) ??
    index.attributes.filter((attribute) => !attribute.isHidden);
  const presented = compactRecord(index, record, {
    attributes: shown,
    links: view,
    referenceLabels,
    textLimit: null,
  });
  const provenance = provenanceOf(shown, record);
  if (Object.keys(provenance).length > 0) {
    presented.provenance = provenance;
  }
  return { object: index.object.slug, record: presented };
};

const presentRelated = async (
  input: z.output<typeof recordRefInput>,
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
  input: z.output<typeof recordEventsInput>,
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
  write: (
    context: ORPCContext,
  ) => Promise<{ records: readonly WrittenRecord[]; warning?: WriteWarning }>,
) => {
  const {
    index,
    result: { records, warning },
  } = await answerWithIndex(
    writeRecords({ object, organizationId: view.organizationId }, () => write(context)),
    view,
    object,
  );
  return writtenRecords(index, records, warning, view);
};

const presentCreated = async (
  input: z.output<typeof createRecordsInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, (context) =>
    call(appRouter.records.create, input, { context }),
  );

const presentUpdated = async (
  input: z.output<typeof updateRecordInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, async (context) => {
    const { record, warning } = await call(appRouter.records.update, input, { context });
    return { records: [record], warning };
  });

const presentUpdatedMany = async (
  input: z.output<typeof updateRecordsInput>,
  presenterCall: PresenterCall,
): Promise<JsonValue> =>
  await presentWrite(input.object, presenterCall, (context) =>
    call(appRouter.records.updateMany, input, { context }),
  );

/**
 * A page layout as an agent reads it: each slot's sections in order (id, title, options with
 * attributes by slug, whose options apply, and when not shown, who hid it or why it can't show),
 * the sections that can be added, each section's options schema, the layers' revisions (what
 * layouts_update takes back) and the diagnostics. `slugs` names a record page's attributes by id.
 */
export const presentLayout = (layout: Layout, slugs: ReadonlyMap<string, string>): JsonObject => {
  const slugOf = (id: string) => slugs.get(id);
  const contributions = new Map(
    layout.contributions.map((contribution) => [contribution.id, contribution]),
  );
  const presentSection = (section: ResolvedSection): JsonObject => {
    const schema = contributions.get(section.id)?.optionsSchema ?? null;
    const fields = schema === null ? new Map() : attributeRefFieldsOfJsonSchema(schema);
    const presented: JsonObject = {
      id: section.id,
      options: presentAttributeRefs(section.options, fields, slugOf),
      optionsFrom: section.optionsFrom,
      title: section.title,
    };
    if (section.hiddenBy !== null) {
      presented.hidden = true;
      presented.hiddenBy = section.hiddenBy;
    }
    if (section.state !== "available") {
      presented.state = section.state;
    }
    return presented;
  };
  return {
    diagnostics: toJson(layout.diagnostics),
    object: layout.object?.slug ?? null,
    offered: layout.offered.map((id) => ({ id, title: contributions.get(id)?.title ?? id })),
    optionsSchemas: Object.fromEntries(
      layout.contributions.flatMap((contribution) =>
        contribution.optionsSchema === null ? [] : [[contribution.id, contribution.optionsSchema]],
      ),
    ),
    revisions: { everyone: layout.layers.everyone.revision, me: layout.layers.me.revision },
    slots: Object.fromEntries(
      layout.slots.map((slot) => [slot.slot, slot.sections.map(presentSection)]),
    ),
    surface: layout.surface,
  };
};

/** A layout procedure's answer, presented, with a record page's attributes by slug. */
const presentLayoutOf = async (
  { layout }: { layout: Layout },
  { organizationId }: PresentView,
): Promise<JsonObject> => {
  if (layout.object === null) {
    return presentLayout(layout, new Map());
  }
  const index = await openObjectIndex(organizationId, layout.object.id);
  return presentLayout(layout, index.slugs);
};

const presenters = {
  "apiKeys.create": presenter(createApiKeyInput, async (input, { context }) => {
    const result = await call(appRouter.apiKeys.create, input, { context });
    return {
      apiKey: toJson(result.apiKey),
      note: "The token is shown once: store it now; it can't be read again.",
      token: result.token,
    };
  }),
  "dataSources.importTables": presenter(importTablesInput, async (input, { context }) => {
    const { objects } = await call(appRouter.dataSources.importTables, input, { context });
    return {
      imported: objects.map((object) => ({ name: object.labelPlural, slug: object.slug })),
    };
  }),
  "dataSources.introspect": presenter(introspectInput, async (input, { context }) => {
    const { tables } = await call(appRouter.dataSources.introspect, input, { context });
    return input.tables === undefined
      ? presentTableList(tables)
      : { tables: tables.map((table) => presentTable(table, true)) };
  }),
  "layouts.get": presenter(layoutTargetInput, async (input, { context, view }) =>
    presentLayoutOf(await call(appRouter.layouts.get, input, { context }), view),
  ),
  "layouts.restore": presenter(restoreLayoutInput, async (input, { context, view }) =>
    presentLayoutOf(await call(appRouter.layouts.restore, input, { context }), view),
  ),
  "layouts.update": presenter(updateLayoutInput, async (input, { context, view }) =>
    presentLayoutOf(await call(appRouter.layouts.update, input, { context }), view),
  ),
  "objects.get": presenter(
    objectRefInput,
    async (input, { context, view }) =>
      await presentObject(await call(appRouter.objects.get, input, { context }), view),
  ),
  "objects.list": presenter(z.object({}), async (_input, { context }) => {
    const [{ objects }, { dataSources }] = await Promise.all([
      call(appRouter.objects.list, {}, { context }),
      call(appRouter.dataSources.list, {}, { context }),
    ]);
    const sourceNames = new Map(dataSources.map((source) => [source.id, source.name]));
    return {
      objects: objects.map((object) => ({
        dataSource: sourceNames.get(object.dataSourceId) ?? object.dataSourceId,
        name: object.labelPlural,
        slug: object.slug,
      })),
    };
  }),
  "plugins.runAction": presenter(runActionInput, async (input, { context }) => {
    const outcome = await call(appRouter.plugins.runAction, input, { context });
    const presented: JsonObject =
      outcome.kind === "run"
        ? {
            next: "The action goes on in the background: wait for it with runs_get (waitSeconds up to 20).",
            run: compactRun(outcome.run),
          }
        : { data: compactValue(outcome.data, LIST_TEXT_LIMIT), message: outcome.message };
    return presented;
  }),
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
  "runs.cancel": presenter(runIdInput, async (input, { context }) => {
    const { run } = await call(appRouter.runs.cancel, input, { context });
    return { run: compactRun(run) };
  }),
  "runs.get": presenter(getRunInput, async (input, { context }) => {
    const { events, run } = await call(appRouter.runs.get, input, { context });
    return { log: events.slice(-RUN_LOG_LINES).map(compactRunEvent), run: compactRun(run) };
  }),
  "runs.list": presenter(listRunsInput, async (input, { context }) => {
    const { nextCursor, runs } = await call(appRouter.runs.list, input, { context });
    return { nextCursor, runs: runs.map(compactRun) };
  }),
  "views.create": presenter(createViewInput, (input, { context, view }) =>
    presentAnsweredView(call(appRouter.views.create, input, { context }), view, input.object),
  ),
  "views.update": presenter(updateViewInput, (input, { context, view }) =>
    presentAnsweredView(call(appRouter.views.update, input, { context }), view, input.object),
  ),
  "workspace.invitations": presenter(z.object({}), async (_input, { context, view }) => {
    const { invitations } = await call(appRouter.workspace.invitations, {}, { context });
    return {
      invitations: invitations.map((invitation) => ({
        ...invitation,
        url: invitationLink(view.origin, invitation.id),
      })),
    };
  }),
  "workspace.invite": presenter(inviteInput, async (input, { context, view }) => {
    const { invitation } = await call(appRouter.workspace.invite, input, { context });
    return { invitation: { ...invitation, url: invitationLink(view.origin, invitation.id) } };
  }),
} satisfies Record<string, Presenter>;

const PRESENTERS: ReadonlyMap<string, Presenter> = new Map(Object.entries(presenters));

/**
 * The presenter of the procedure at `path` (`records.list`): its own, or one that passes its
 * result through (`passThrough`) with the procedure's input.
 */
export const presenterOf = (path: ProcedurePath): Presenter =>
  PRESENTERS.get(path.join(".")) ?? passThrough(path);
