import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { Run } from "@repo/contract/plugin/plugin-schema";

import { AI_ATTRIBUTE_TYPE } from "../config";

/** A writable, visible text attribute; override what the test is about. */
export const makeAttribute = (overrides: Partial<Attribute> & { slug: string }): Attribute => ({
  columnName: overrides.slug,
  config: {},
  description: null,
  drift: "ok",
  id: `attr-${overrides.slug}`,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: overrides.slug,
  objectId: "object-1",
  pgType: "text",
  position: 0,
  storage: "column",
  type: "text",
  ...overrides,
});

/** An `ai-enrich/ai` overlay attribute with the given `config.plugin`. */
export const makeAiAttribute = (slug: string, plugin: JsonObject): Attribute =>
  makeAttribute({
    columnName: null,
    config: { plugin },
    pgType: null,
    slug,
    storage: "overlay",
    type: AI_ATTRIBUTE_TYPE,
  });

/** A managed object with a key (`object-1`, People); override what the test is about. */
export const makeObject = (overrides: Partial<CrmObject> = {}): CrmObject => ({
  approxRows: null,
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  color: null,
  dataSourceId: "source-1",
  description: null,
  icon: "users",
  id: "object-1",
  labelAttributeId: null,
  labelPlural: "People",
  labelSingular: "Person",
  origin: "managed",
  position: 0,
  primaryKey: ["id"],
  slug: "people",
  sourceSchema: "ws_test",
  sourceTable: "people",
  ...overrides,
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
