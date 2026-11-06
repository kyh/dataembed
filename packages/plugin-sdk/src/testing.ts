/**
 * Fixtures for plugins' unit tests: an attribute, an object and a `PluginContext` whose services
 * reject unless the test overrides them. Tests only; no runtime code imports this.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import type { PluginContext } from "./server";

const unavailable = () => Promise.reject(new Error("Not available in this test"));
const ignore = () => null;

/** A writable, visible text attribute of `object-1`; override what the test is about. */
export const makeAttribute = (overrides: Partial<Attribute> & { slug: string }): Attribute => ({
  columnName: overrides.slug,
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  id: `attr-${overrides.slug}`,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: overrides.slug,
  objectId: "object-1",
  position: 0,
  sortable: true,
  sourceType: "text",
  storage: "column",
  type: "text",
  writable: { create: true, update: true },
  ...overrides,
});

/**
 * A managed object with a key (`object-1`, Companies), labelled by its `name` attribute (the id
 * `makeAttribute({ slug: "name" })` gets); override what the test is about.
 */
export const makeObject = (overrides: Partial<CrmObject> = {}): CrmObject => ({
  approxRows: null,
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  color: null,
  dataSourceId: "source-1",
  description: null,
  icon: "building",
  id: "object-1",
  labelAttributeId: "attr-name",
  labelPlural: "Companies",
  labelSingular: "Company",
  origin: "managed",
  position: 0,
  primaryKey: ["id"],
  slug: "companies",
  sourceSchema: "ws_test",
  sourceTable: "companies",
  ...overrides,
});

/**
 * A `PluginContext` for unit tests: a fixed actor and workspace, no AI, no secrets, pages that
 * never load, and every other service (kv and records included) rejecting. Override the parts a
 * test exercises.
 */
export const makePluginContext = (overrides: Partial<PluginContext> = {}): PluginContext => ({
  actor: { id: "user-1", name: "Ada", type: "user" },
  ai: { model: () => Promise.resolve(null), modelId: () => Promise.resolve(null) },
  kv: { delete: unavailable, get: unavailable, set: unavailable },
  log: { error: ignore, info: ignore, warn: ignore },
  objects: { createAttribute: unavailable, get: unavailable, list: unavailable },
  pluginId: "test-plugin",
  records: {
    create: unavailable,
    get: unavailable,
    getMany: unavailable,
    list: unavailable,
    setCells: unavailable,
    update: unavailable,
  },
  runs: { start: unavailable },
  secrets: { get: () => Promise.resolve(null) },
  settings: {},
  signal: new AbortController().signal,
  web: { fetchPage: () => Promise.resolve(null) },
  workspace: { id: "workspace-1" },
  ...overrides,
});
