/**
 * How the agent tools present procedure results to a model. Each presenter calls its procedure
 * through the app router (so auth, scopes, roles, validation and DTO projections are the
 * router's own) and turns the DTO into compact JSON: record values keyed by attribute slug (cut
 * in lists and write results, and named as cut), absolute links, runs with their log tail,
 * invitations with their link. A few set the agent page size of the tool's `limit`.
 *
 * Procedures without a presenter pass their result through whole (`passThrough`): reads are
 * bounded by the read limit (`MAX_READ_RESULT_CHARS`, which refuses rather than cuts), writes by
 * their input. Write presenters stay small whatever the write (at most 100 record entries).
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, Provenance, RecordRow } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { createApiKeyInput } from "@repo/contract/ai/ai-schema";
import { importTablesInput, introspectInput } from "@repo/contract/data-source/data-source-schema";
import type {
  IntrospectedColumn,
  IntrospectedTable,
} from "@repo/contract/data-source/data-source-schema";
import { objectRefInput } from "@repo/contract/object/object-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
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
  RecordChange,
  RecordEvent,
  RecordEventKind,
  WriteWarning,
} from "@repo/contract/record/record-schema";
import { inviteInput } from "@repo/contract/workspace/workspace-schema";
import { call, ORPCError } from "@orpc/server";

import { describeAttribute } from "../crm/describe";
import { resolveAttributes } from "../crm/metadata";
import type { ORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import {
  compactRecord,
  compactValue,
  compactWarning,
  compactWritten,
  LIST_TEXT_LIMIT,
  MAX_READ_RESULT_CHARS,
  NOT_READ_BACK_NOTE,
  recordUrl,
  shortenedValue,
} from "./compact";
import { compactRun, compactRunEvent } from "./compact-run";
import type { ObjectIndex } from "./object-index";
import { objectSlugs, openObjectIndex } from "./object-index";

/** Who the result is for: links point at `origin`; ids-only writes for callers that can't read. */
export interface PresentView {
  organizationId: string;
  origin: string;
  /** The caller holds `records:read`: a write's records come back with their values. */
  readsRecords: boolean;
}

export interface PresenterCall {
  /** The router context the procedure is called with (the caller's principal). */
  context: ORPCContext;
  view: PresentView;
}

/** Calls the procedure with the agent's validated input and presents its result. */
export type Present = (input: Readonly<JsonObject>, call: PresenterCall) => Promise<JsonValue>;

export interface Presenter {
  /** The tool's `limit`, narrower than the procedure's own so a page fits a model's context. */
  pageSize?: { default: number; max: number };
  present: Present;
}

/** The latest log lines returned with a run. */
const RUN_LOG_LINES = 20;
/** A multi-record write lists at most this many records. */
const MAX_WRITE_ENTRIES = 100;

/**
 * A procedure's result as JSON for a model, as the HTTP API would send it (dates as ISO text,
 * nothing undefined), whole.
 */
export const passThrough = <TResult>(result: TResult): JsonValue =>
  jsonValueSchema.parse(JSON.parse(JSON.stringify(result) ?? "null"));

const labelOf = (index: ObjectIndex, record: RecordRow) => {
  const value = index.labelAttribute ? record.values[index.labelAttribute.id] : null;
  return value === null || value === undefined || value === "" ? null : String(value);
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
  records: readonly RecordRow[],
  warning: WriteWarning | undefined,
  { origin, readsRecords }: PresentView,
): JsonObject => {
  const [only] = records;
  if (only && records.length === 1) {
    return {
      object: index.object.slug,
      record: compactWritten(index, only, { canRead: readsRecords, origin }),
      ...compactWarning(index, warning),
    };
  }
  const listed = records.slice(0, MAX_WRITE_ENTRIES);
  const presented: JsonObject = {
    count: records.length,
    object: index.object.slug,
    records: listed.map((record): JsonObject =>
      readsRecords
        ? {
            id: record.id,
            label: labelOf(index, record),
            url: recordUrl(origin, index.object, record.id),
          }
        : { id: record.id },
    ),
    ...compactWarning(index, warning),
  };
  if (readsRecords && records.some((record) => Object.keys(record.values).length === 0)) {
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

/** A view's config with attributes named by slug, as `views_update` takes it back. */
const presentViewConfig = (config: ViewConfig, slugs: ReadonlyMap<string, string>) => {
  const slug = (attributeId: string) => slugs.get(attributeId) ?? attributeId;
  return passThrough({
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
    search: config.search,
    sorts: config.sorts.map((sort) => ({
      attributeId: slug(sort.attributeId),
      direction: sort.direction,
    })),
  });
};

/** An object with its attributes as `workspace_describe` names them and views by slug. */
const presentObject = async (
  { attributes, object, views }: ObjectWithSchema,
  { organizationId }: PresentView,
): Promise<JsonObject> => {
  const slugsById = await objectSlugs(organizationId);
  const attributeSlugs = new Map(attributes.map((attribute) => [attribute.id, attribute.slug]));
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  return {
    attributes: attributes.map((attribute) =>
      passThrough(describeAttribute(attribute, slugsById, "full")),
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
    views: views.map((view) => ({
      config: presentViewConfig(view.config, attributeSlugs),
      id: view.id,
      name: view.name,
    })),
  };
};

/** A column of an introspected table; flags only when they hold. */
const presentColumn = (column: IntrospectedColumn): JsonObject => {
  const presented: JsonObject = {
    attributeType: column.attributeType,
    name: column.name,
    pgType: column.pgType,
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

const invitationLink = (origin: string, invitationId: string) => `${origin}/invite/${invitationId}`;

const listedAttributes = (index: ObjectIndex, refs: readonly string[] | undefined) =>
  refs ? resolveAttributes(index.object.labelPlural, index.attributes, refs) : undefined;

const presentRecordList: Present = async (raw, { context, view }) => {
  const input = listRecordsInput.parse(raw);
  const page = await call(appRouter.records.list, input, { context });
  const index = await openObjectIndex(view.organizationId, input.object);
  const shown: readonly Attribute[] | undefined = listedAttributes(index, input.attributeIds);
  return {
    nextCursor: page.nextCursor,
    object: index.object.slug,
    records: page.rows.map((row) =>
      compactRecord(index, row, {
        attributes: shown,
        origin: view.origin,
        referenceLabels: page.referenceLabels,
        textLimit: LIST_TEXT_LIMIT,
      }),
    ),
    total: { ...page.total },
  };
};

const presentRecord: Present = async (raw, { context, view }) => {
  const input = getRecordInput.parse(raw);
  const { record, referenceLabels } = await call(appRouter.records.get, input, { context });
  const index = await openObjectIndex(view.organizationId, input.object);
  const shown = listedAttributes(index, input.attributeIds);
  const presented = compactRecord(index, record, {
    attributes: shown,
    origin: view.origin,
    referenceLabels,
    textLimit: null,
  });
  const provenance = provenanceOf(shown ?? index.attributes, record);
  if (Object.keys(provenance).length > 0) {
    presented.provenance = provenance;
  }
  return { object: index.object.slug, record: presented };
};

const presentRelated: Present = async (raw, { context, view }) => {
  const input = recordRefInput.parse(raw);
  const { related } = await call(appRouter.records.related, input, { context });
  return {
    related: related.map((group) => {
      const labelId = group.object.labelAttributeId;
      return {
        object: group.object.slug,
        records: group.rows.map((row) => {
          const label = labelId ? row.values[labelId] : null;
          return {
            id: row.id,
            label: label === null || label === undefined ? null : String(label),
            url: recordUrl(view.origin, group.object, row.id),
          };
        }),
        total: group.total,
        via: group.attribute.slug,
      };
    }),
  };
};

const presentEvents: Present = async (raw, { context, view }) => {
  const input = recordEventsInput.parse(raw);
  const { events } = await call(appRouter.records.events, input, { context });
  const index = await openObjectIndex(view.organizationId, input.object);
  const slugs = new Map(index.attributes.map((attribute) => [attribute.id, attribute.slug]));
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
    const index = await openObjectIndex(organizationId, object);
    const reference = index.attributes.find(
      (attribute) =>
        attribute.type === "record_reference" && error.message.startsWith(`${attribute.label}: `),
    );
    const targetId = reference?.config.reference?.targetObjectId;
    if (!reference || !targetId) {
      throw error;
    }
    const slugs = await objectSlugs(organizationId);
    const target = slugs.get(targetId) ?? targetId;
    throw new ORPCError("BAD_REQUEST", {
      cause: error,
      message: `${error.message} ${reference.label} takes the id of a record of ${target}: records_search with object "${target}" finds it by name.`,
    });
  }
};

const presentCreated: Present = async (raw, { context, view }) => {
  const input = createRecordsInput.parse(raw);
  const { records, warning } = await writeRecords(
    { object: input.object, organizationId: view.organizationId },
    () => call(appRouter.records.create, input, { context }),
  );
  const index = await openObjectIndex(view.organizationId, input.object);
  return writtenRecords(index, records, warning, view);
};

const presentUpdated: Present = async (raw, { context, view }) => {
  const input = updateRecordInput.parse(raw);
  const { record, warning } = await writeRecords(
    { object: input.object, organizationId: view.organizationId },
    () => call(appRouter.records.update, input, { context }),
  );
  const index = await openObjectIndex(view.organizationId, input.object);
  return writtenRecords(index, [record], warning, view);
};

const presentUpdatedMany: Present = async (raw, { context, view }) => {
  const input = updateRecordsInput.parse(raw);
  const { records, warning } = await writeRecords(
    { object: input.object, organizationId: view.organizationId },
    () => call(appRouter.records.updateMany, input, { context }),
  );
  const index = await openObjectIndex(view.organizationId, input.object);
  return writtenRecords(index, records, warning, view);
};

const presenters = {
  "apiKeys.create": {
    present: async (raw, { context }) => {
      const result = await call(appRouter.apiKeys.create, createApiKeyInput.parse(raw), {
        context,
      });
      return {
        apiKey: passThrough(result.apiKey),
        note: "The token is shown once: store it now; it can't be read again.",
        token: result.token,
      };
    },
  },
  "dataSources.importTables": {
    present: async (raw, { context }) => {
      const { objects } = await call(
        appRouter.dataSources.importTables,
        importTablesInput.parse(raw),
        { context },
      );
      return {
        imported: objects.map((object) => ({ name: object.labelPlural, slug: object.slug })),
      };
    },
  },
  "dataSources.introspect": {
    present: async (raw, { context }) => {
      const input = introspectInput.parse(raw);
      const { tables } = await call(appRouter.dataSources.introspect, input, { context });
      return input.tables === undefined
        ? presentTableList(tables)
        : { tables: tables.map((table) => presentTable(table, true)) };
    },
  },
  "objects.get": {
    present: async (raw, { context, view }) =>
      await presentObject(
        await call(appRouter.objects.get, objectRefInput.parse(raw), { context }),
        view,
      ),
  },
  "objects.list": {
    present: async (_raw, { context }) => {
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
    },
  },
  "plugins.runAction": {
    present: async (raw, { context }) => {
      const outcome = await call(appRouter.plugins.runAction, runActionInput.parse(raw), {
        context,
      });
      const presented: JsonObject =
        outcome.kind === "run"
          ? {
              next: "The action goes on in the background: wait for it with runs_get (waitSeconds up to 20).",
              run: compactRun(outcome.run),
            }
          : { data: compactValue(outcome.data, LIST_TEXT_LIMIT), message: outcome.message };
      return presented;
    },
  },
  "records.create": { present: presentCreated },
  "records.events": { pageSize: { default: 20, max: 100 }, present: presentEvents },
  "records.get": { present: presentRecord },
  "records.list": { pageSize: { default: 20, max: 50 }, present: presentRecordList },
  "records.related": { present: presentRelated },
  "records.update": { present: presentUpdated },
  "records.updateMany": { present: presentUpdatedMany },
  "runs.cancel": {
    present: async (raw, { context }) => {
      const { run } = await call(appRouter.runs.cancel, runIdInput.parse(raw), { context });
      return { run: compactRun(run) };
    },
  },
  "runs.get": {
    present: async (raw, { context }) => {
      const { events, run } = await call(appRouter.runs.get, getRunInput.parse(raw), { context });
      return { log: events.slice(-RUN_LOG_LINES).map(compactRunEvent), run: compactRun(run) };
    },
  },
  "runs.list": {
    present: async (raw, { context }) => {
      const { nextCursor, runs } = await call(appRouter.runs.list, listRunsInput.parse(raw), {
        context,
      });
      return { nextCursor, runs: runs.map(compactRun) };
    },
  },
  "workspace.invitations": {
    present: async (raw, { context, view }) => {
      const { invitations } = await call(appRouter.workspace.invitations, {}, { context });
      return {
        invitations: invitations.map((invitation) => ({
          ...invitation,
          url: invitationLink(view.origin, invitation.id),
        })),
      };
    },
  },
  "workspace.invite": {
    present: async (raw, { context, view }) => {
      const { invitation } = await call(appRouter.workspace.invite, inviteInput.parse(raw), {
        context,
      });
      return { invitation: { ...invitation, url: invitationLink(view.origin, invitation.id) } };
    },
  },
} satisfies Record<string, Presenter>;

/**
 * Every presenter, by procedure path (`records.list`). Paths without one pass their result
 * through (`passThrough`).
 */
export const PRESENTERS: ReadonlyMap<string, Presenter> = new Map(Object.entries(presenters));
