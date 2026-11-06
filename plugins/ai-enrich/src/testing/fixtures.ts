import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { Run } from "@repo/contract/plugin/plugin-schema";
import { makeAttribute } from "@repo/plugin-sdk/testing";

import { AI_ATTRIBUTE_TYPE } from "../config";

/** An `ai-enrich/ai` overlay attribute with the given `config.plugin`. */
export const makeAiAttribute = (slug: string, plugin: JsonObject): Attribute =>
  makeAttribute({
    columnName: null,
    config: { plugin },
    slug,
    sortable: false,
    sourceType: null,
    storage: "overlay",
    type: AI_ATTRIBUTE_TYPE,
  });

/** A queued run of the plugin's fill job. */
export const makeQueuedRun = (id: string): Run => ({
  actionId: "event:record.created",
  createdAt: "2026-10-27T00:00:00.000Z",
  error: null,
  finishedAt: null,
  id,
  objectId: "object-1",
  pluginId: "ai-enrich",
  progress: { done: 0, label: null, total: null },
  result: null,
  startedAt: null,
  status: "queued",
  title: "Fill",
});
