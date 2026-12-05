import { call } from "@orpc/server";
import type { ActivityEntry, RecordChange } from "@repo/contract/activity/activity-schema";
import { listActivityInput } from "@repo/contract/activity/activity-schema";
import type { JsonObject, Provenance } from "@repo/contract/value/value-schema";
import { sameJson } from "@repo/contract/value/value-text";

import { appRouter } from "../../root-router.ts";
import { LIST_TEXT_LIMIT, shortenedValue } from "../compact.ts";
import { objectSlugs, openObjectIndex } from "../object-index.ts";
import type { CheckedInput, PresenterCall, Presenters } from "./presenter.ts";
import { agentLimit, presenter, toJson } from "./presenter.ts";

const presentProvenance = ({ actor, evidence, model, reasoning, sources }: Provenance) => {
  const told: JsonObject = {};

  if (actor) {
    told.by = `${actor.name} (${actor.kind})`;
  }

  if (model !== undefined && model !== "") {
    told.model = model;
  }

  if (sources && sources.length > 0) {
    told.sources = sources.map((source) => {
      const ref: JsonObject = { url: source.url };

      if (source.title !== undefined && source.title !== "") {
        ref.title = source.title;
      }

      return ref;
    });
  }

  if (evidence !== undefined && evidence !== "") {
    told.evidence = evidence;
  }

  if (reasoning !== undefined && reasoning !== "") {
    told.reasoning = reasoning;
  }

  return told;
};

type LoggedValue = Omit<RecordChange, "before"> & { before?: RecordChange["before"] };

const presentChange = (change: LoggedValue) => {
  const after = shortenedValue(change.after, LIST_TEXT_LIMIT);
  const presented: JsonObject = { after: after.value };
  const truncated: JsonObject = {};

  if (after.cutFrom !== null) {
    truncated.after = after.cutFrom;
  }

  if (change.before !== undefined) {
    if (sameJson(change.before, change.after)) {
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

const presentChangeBody = (
  slugs: ReadonlyMap<string, string>,
  entry: Exclude<ActivityEntry, { kind: SummaryKind }>,
) => {
  switch (entry.kind) {
    case "record_created":
    case "record_updated": {
      if (entry.cleared === true) {
        const body: JsonObject = {
          cleared: true,
          fields: entry.changes.map((change) => slugs.get(change.fieldId) ?? change.fieldId),
        };

        return body;
      }

      const body: JsonObject = {
        changes: Object.fromEntries(
          entry.changes.map((change: LoggedValue) => [
            slugs.get(change.fieldId) ?? change.fieldId,
            presentChange(change),
          ]),
        ),
      };

      return body;
    }

    case "record_deleted": {
      const body: JsonObject = {};

      return body;
    }

    case "note_added": {
      const body: JsonObject = { message: entry.message };

      return body;
    }

    case "layer_updated": {
      const body: JsonObject =
        entry.cleared === true
          ? { audience: entry.audience, cleared: true, target: toJson(entry.target) }
          : {
              after: toJson(entry.after),
              audience: entry.audience,
              before: toJson(entry.before),
              target: toJson(entry.target),
            };

      return body;
    }

    case "view_created": {
      const body: JsonObject = { name: entry.name, viewId: entry.viewId };

      return body;
    }

    case "view_updated": {
      const body: JsonObject = {
        after: toJson(entry.after),
        before: toJson(entry.before),
        viewId: entry.viewId,
      };

      return body;
    }

    case "view_deleted": {
      const body: JsonObject = {
        name: entry.view.name,
        viewId: entry.view.id,
        ...(entry.cleared === true && { cleared: true }),
      };

      return body;
    }

    case "schema_changed": {
      const body: JsonObject = { summary: entry.summary };

      return body;
    }

    case "plugin_deleted": {
      const body: JsonObject = { name: entry.name, pluginId: entry.pluginId };

      return body;
    }

    case "field_updated": {
      const body: JsonObject = {
        after: toJson(entry.after),
        fieldId: entry.fieldId,
        before: toJson(entry.before),
        name: entry.name,
      };

      return body;
    }

    case "object_updated": {
      const body: JsonObject = {
        after: toJson(entry.after),
        before: toJson(entry.before),
        name: entry.name,
      };

      return body;
    }

    case "order_updated": {
      const body: JsonObject = { list: entry.list, moves: toJson(entry.moves) };

      return body;
    }

    case "sql_executed": {
      const body: JsonObject = {
        dataSource: entry.dataSource.name,
        statements: entry.statements.map(({ command, rowCount }) =>
          rowCount === null ? command : `${command} ${rowCount}`,
        ),
      };

      return body;
    }

    default: {
      const unknownKind: never = entry;

      return unknownKind;
    }
  }
};

const SUMMARY_KINDS = [
  "records_imported",
  "records_seeded",
  "records_unseeded",
  "view_published",
  "view_unpublished",
] as const;

type SummaryKind = (typeof SUMMARY_KINDS)[number];

type SummaryEntry = Extract<ActivityEntry, { kind: SummaryKind }>;

const isSummary = (entry: ActivityEntry): entry is SummaryEntry =>
  SUMMARY_KINDS.some((kind) => kind === entry.kind);

const presentSummary = (entry: SummaryEntry) => {
  switch (entry.kind) {
    case "records_imported": {
      const body: JsonObject = {
        inserted: entry.inserted,
        skipped: entry.skipped,
        updated: entry.updated,
      };

      return body;
    }

    case "records_seeded":
    case "records_unseeded": {
      const body: JsonObject = { count: entry.count };

      return body;
    }

    case "view_published":
    case "view_unpublished": {
      const body: JsonObject = { link: entry.linkId, name: entry.name };

      return body;
    }

    default: {
      const unknownKind: never = entry;

      return unknownKind;
    }
  }
};

const presentBody = (slugs: ReadonlyMap<string, string>, entry: ActivityEntry) =>
  isSummary(entry) ? presentSummary(entry) : presentChangeBody(slugs, entry);

const presentEntry = (
  objects: ReadonlyMap<string, string>,
  slugs: ReadonlyMap<string, string>,
  entry: ActivityEntry,
) => {
  const presented: JsonObject = {
    actor: `${entry.actor.name} (${entry.actor.kind})`,
    at: entry.createdAt,
    id: entry.id,
    kind: entry.kind,
    ...presentBody(slugs, entry),
    undo: toJson(entry.undo),
  };

  if (entry.objectId !== null && entry.objectId !== "") {
    presented.object = objects.get(entry.objectId) ?? entry.objectId;
  }

  if (entry.recordId !== null && entry.recordId !== "") {
    presented.recordId = entry.recordId;
  }

  if (entry.viewName !== null && entry.viewName !== "") {
    presented.view = entry.viewName;
  }

  if (entry.revertsActivityId !== null && entry.revertsActivityId !== "") {
    presented.reverts = entry.revertsActivityId;
  }

  if (entry.agentSessionId !== null && entry.agentSessionId !== "") {
    presented.agentSession = entry.agentSessionId;
  }

  return presented;
};

const presentActivity = async (
  input: CheckedInput<typeof listActivityInput>,
  { context, links }: PresenterCall,
) => {
  const page = await call(appRouter.activity.list, input, { context });

  const changed = new Set(
    page.entries.flatMap((entry) =>
      (entry.kind === "record_created" || entry.kind === "record_updated") &&
      entry.objectId !== null &&
      entry.objectId !== ""
        ? [entry.objectId]
        : [],
    ),
  );

  const [objects, indexes] = await Promise.all([
    objectSlugs(links.workspaceId),
    Promise.all(
      [...changed].map(async (objectId) => await openObjectIndex(links.workspaceId, objectId)),
    ),
  ]);

  const slugs = new Map(indexes.flatMap((index) => [...index.slugs]));

  return {
    entries: page.entries.map((entry) => presentEntry(objects, slugs, entry)),
    nextCursor: page.nextCursor,
  };
};

export const activityPresenters = {
  "activity.list": presenter(
    listActivityInput.extend({ limit: agentLimit(20, 100) }),
    presentActivity,
  ),
} satisfies Presenters;
