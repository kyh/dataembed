import type { ActivityEntry, RecordChange } from "@repo/contract/activity/activity-schema";
import { listActivityInput } from "@repo/contract/activity/activity-schema";
import type { JsonObject, JsonValue, Provenance } from "@repo/contract/crm/value-schema";
import { sameJson } from "@repo/contract/crm/value-text";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import { LIST_TEXT_LIMIT, shortenedValue } from "../compact";
import { objectSlugs, openObjectIndex } from "../object-index";
import type { CheckedInput, PresenterCall, Presenters } from "./presenter";
import { agentLimit, presenter, toJson } from "./presenter";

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

/** A logged field: a create's has no `before`. */
type LoggedValue = Omit<RecordChange, "before"> & { before?: RecordChange["before"] };

const presentChange = (change: LoggedValue): JsonObject => {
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

const presentBody = (slugs: ReadonlyMap<string, string>, entry: ActivityEntry): JsonObject => {
  switch (entry.kind) {
    case "record_created":
    case "record_updated": {
      if (entry.cleared === true) {
        return {
          cleared: true,
          fields: entry.changes.map(
            (change) => slugs.get(change.attributeId) ?? change.attributeId,
          ),
        };
      }
      return {
        changes: Object.fromEntries(
          entry.changes.map((change: LoggedValue) => [
            slugs.get(change.attributeId) ?? change.attributeId,
            presentChange(change),
          ]),
        ),
      };
    }
    case "record_deleted": {
      return {};
    }
    case "comment": {
      return { message: entry.message };
    }
    case "layer_updated": {
      return entry.cleared === true
        ? { audience: entry.audience, cleared: true, target: toJson(entry.target) }
        : {
            after: toJson(entry.after),
            audience: entry.audience,
            before: toJson(entry.before),
            target: toJson(entry.target),
          };
    }
    case "view_created": {
      return { name: entry.name, viewId: entry.viewId };
    }
    case "view_updated": {
      return { after: toJson(entry.after), before: toJson(entry.before), viewId: entry.viewId };
    }
    case "view_deleted": {
      return {
        name: entry.view.name,
        viewId: entry.view.id,
        ...(entry.cleared === true && { cleared: true }),
      };
    }
    case "schema_changed": {
      return { summary: entry.summary };
    }
    case "records_imported": {
      return { inserted: entry.inserted, skipped: entry.skipped, updated: entry.updated };
    }
    case "plugin_deleted": {
      return { name: entry.name, pluginId: entry.pluginId };
    }
    case "attribute_updated": {
      return {
        after: toJson(entry.after),
        attributeId: entry.attributeId,
        before: toJson(entry.before),
        name: entry.name,
      };
    }
    case "object_updated": {
      return { after: toJson(entry.after), before: toJson(entry.before), name: entry.name };
    }
    default: {
      const unknownKind: never = entry;
      return unknownKind;
    }
  }
};

const presentEntry = (
  objects: ReadonlyMap<string, string>,
  slugs: ReadonlyMap<string, string>,
  entry: ActivityEntry,
): JsonObject => {
  const presented: JsonObject = {
    actor: `${entry.actor.name} (${entry.actor.type})`,
    at: entry.createdAt,
    id: entry.id,
    kind: entry.kind,
    ...presentBody(slugs, entry),
    undo: toJson(entry.undo),
  };
  if (entry.objectId) {
    presented.object = objects.get(entry.objectId) ?? entry.objectId;
  }
  if (entry.recordId) {
    presented.recordId = entry.recordId;
  }
  if (entry.viewName) {
    presented.view = entry.viewName;
  }
  if (entry.revertsId) {
    presented.reverts = entry.revertsId;
  }
  return presented;
};

const presentActivity = async (
  input: CheckedInput<typeof listActivityInput>,
  { context, view }: PresenterCall,
): Promise<JsonValue> => {
  const page = await call(appRouter.activity.list, input, { context });
  const changed = new Set(
    page.entries.flatMap((entry) =>
      (entry.kind === "record_created" || entry.kind === "record_updated") && entry.objectId
        ? [entry.objectId]
        : [],
    ),
  );
  const [objects, indexes] = await Promise.all([
    objectSlugs(view.organizationId),
    Promise.all([...changed].map((objectId) => openObjectIndex(view.organizationId, objectId))),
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
