/**
 * Fixtures for plugins' unit tests: an attribute, an object, a `PluginContext` whose services
 * reject unless the test overrides them, and a `PluginHost` for rendering plugin components
 * (`renderToString` inside `<PluginHostContext value={fakeHost(…)}>`). Tests only; no runtime code
 * imports this.
 */
import { createElement, Fragment } from "react";
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import type { HostComponents, PluginHost } from "./app";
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
  hasDefault: false,
  id: `attr-${overrides.slug}`,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  label: overrides.slug,
  objectId: "object-1",
  position: 0,
  sortable: true,
  sourceType: "text",
  type: "text",
  writable: { create: true, update: true },
  ...overrides,
});

/**
 * An object with a key (`object-1`, Companies), labelled by its `name` attribute (the id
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
  isHidden: false,
  labelAttributeId: "attr-name",
  labelPlural: "Companies",
  labelSingular: "Company",
  missing: false,
  position: 0,
  primaryKey: ["id"],
  slug: "companies",
  sourceSchema: "ws_test",
  sourceTable: "companies",
  ...overrides,
});

/**
 * A `PluginContext` for unit tests: a fixed actor and workspace, no secrets, and every other
 * service (kv and records included) rejecting. Override the parts a test exercises; a plugin with
 * settings passes them (`settings`, typed by its manifest).
 */
export const makePluginContext = <S extends object = Record<never, never>>(
  overrides: Partial<PluginContext<S>> & (keyof S extends never ? object : { settings: S }),
): PluginContext<S> => ({
  actor: { id: "user-1", name: "Ada", type: "user" },
  agent: { startJob: unavailable },
  kv: { delete: unavailable, get: unavailable, set: unavailable },
  log: { error: ignore, info: ignore, warn: ignore },
  objects: { get: unavailable, list: unavailable },
  pluginId: "test-plugin",
  records: {
    create: unavailable,
    get: unavailable,
    getMany: unavailable,
    list: unavailable,
    update: unavailable,
  },
  secrets: { get: () => Promise.resolve(null) },
  // SAFETY: a plugin without settings (S has no keys) gets none; one with settings passes its
  // own in `overrides`, which the parameter type requires and which replaces this.
  settings: {} as S,
  signal: new AbortController().signal,
  workspace: { id: "workspace-1" },
  ...overrides,
});

/** A value as plain text, the way the fake host's components show it. */
const plainText = (value: JsonValue | undefined) => {
  const text = z.string().safeParse(value);
  return text.success ? text.data : JSON.stringify(value ?? null);
};

const FAKE_COMPONENTS: HostComponents = {
  AggregateChart: ({ input }) => createElement(Fragment, null, `Chart of ${input.object}`),
  AggregateStat: ({ label }) => createElement(Fragment, null, label),
  FieldInput: ({ value }) => createElement(Fragment, null, plainText(value)),
  FieldValue: ({ value }) => createElement(Fragment, null, plainText(value)),
  Link: ({ children }) => createElement(Fragment, null, children),
  NavLink: ({ children }) => createElement(Fragment, null, children),
  RecordLink: ({ children }) => createElement(Fragment, null, children),
  TimeAgo: ({ value }) => createElement(Fragment, null, value),
};

/** Every member access throws: a test that reads or writes passes its own oRPC utils. */
const noOrpc = new Proxy(
  {},
  {
    get: () => {
      throw new Error("fakeHost: pass orpc to read or write");
    },
  },
);

/**
 * A `PluginHost` for plugin component tests: components that render their children or a plain
 * text value, no oRPC (any use throws), and no-op actions. Override the parts a test exercises.
 */
export const fakeHost = (overrides: Partial<PluginHost> = {}): PluginHost => ({
  applyAgentCalls: () => Promise.resolve(),
  components: FAKE_COMPONENTS,
  fields: {
    format: (_attribute, value) => plainText(value),
    type: () => null,
  },
  navigate: () => null,
  // SAFETY: every member access of the proxy throws, so no member's type is ever relied on.
  orpc: noOrpc as PluginHost["orpc"],
  showError: () => null,
  slug: "workspace",
  ...overrides,
});
