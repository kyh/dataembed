import type { JsonObject } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import { getRecord as readRecord, listRecordEvents, relatedRecords } from "../crm/records";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { defineAgentTool } from "./agent-tool";
import { compactRecord, RECORD_TEXT_LIMIT, recordPath } from "./compact";
import { openObjectIndex } from "./object-index";
import type { ObjectIndex } from "./object-index";
import { objectReference, recordIdInput } from "./references";

const ACTIVITY_LIMIT = 10;
const RELATED_PER_ATTRIBUTE = 5;

const activityOf = async (workspace: WorkspaceContext, index: ObjectIndex, recordId: string) => {
  const slugsById = new Map(index.attributes.map((attribute) => [attribute.id, attribute.slug]));
  const slugOf = (attributeId: string) => slugsById.get(attributeId) ?? attributeId;
  const { events } = await listRecordEvents(workspace, {
    limit: ACTIVITY_LIMIT,
    object: index.object.id,
    recordId,
  });
  return events.map((event) => {
    const entry: JsonObject = {
      actor: `${event.actor.name} (${event.actor.type})`,
      at: event.createdAt,
      kind: event.kind,
    };
    if (event.message) {
      entry.message = event.message;
    }
    const changed = event.changes.flatMap((change) =>
      change.superseded === true ? [] : [slugOf(change.attributeId)],
    );
    const superseded = event.changes.flatMap((change) =>
      change.superseded === true ? [slugOf(change.attributeId)] : [],
    );
    if (changed.length > 0) {
      entry.changed = changed;
    }
    if (superseded.length > 0) {
      // Values this write set that a later edit replaced before it was recorded: the record never
      // showed them.
      entry.superseded = superseded;
    }
    return entry;
  });
};

/** Records on other objects that point at this one (e.g. a company's people), a few each. */
const relatedOf = async (workspace: WorkspaceContext, index: ObjectIndex, recordId: string) => {
  const { related } = await relatedRecords(workspace, { object: index.object.id, recordId });
  return related.map((group) => {
    const labelId = group.object.labelAttributeId;
    return {
      object: group.object.slug,
      records: group.rows.slice(0, RELATED_PER_ATTRIBUTE).map((row) => {
        const label = labelId ? row.values[labelId] : null;
        return {
          id: row.id,
          label: label === null || label === undefined ? null : String(label),
          path: recordPath(group.object, row.id),
        };
      }),
      total: group.total,
      via: group.attribute.slug,
    };
  });
};

const getRecordInput = z.object({
  include: z
    .array(z.enum(["activity", "related"]))
    .max(2)
    .default([])
    .describe(
      '"activity": the latest changes and comments (`superseded`: fields a write set that a later edit replaced before it was recorded); "related": records on other objects that reference this one',
    ),
  object: objectReference,
  recordId: recordIdInput,
});

export const getRecord = defineAgentTool({
  description:
    "Reads one record with all of its values (longer text than query_records shows). Optionally includes its recent activity (who changed what, comments) and related records that reference it.",
  effects: { destructive: false, idempotent: true, openWorld: false, writes: false },
  execute: async (workspace, input) => {
    const index = await openObjectIndex(workspace, input.object);
    const { record, referenceLabels } = await readRecord(workspace, {
      object: index.object.id,
      recordId: input.recordId,
    });
    const result: JsonObject = {
      object: index.object.slug,
      record: compactRecord(index, record, { referenceLabels, textLimit: RECORD_TEXT_LIMIT }),
    };
    if (input.include.includes("activity")) {
      result.activity = await activityOf(workspace, index, record.id);
    }
    if (input.include.includes("related")) {
      result.related = await relatedOf(workspace, index, record.id);
    }
    return result;
  },
  inputSchema: getRecordInput,
  label: (input) => `Read ${input.object} ${input.recordId}`,
  name: "get_record",
  scope: "records:read",
  title: "Get a record",
});
