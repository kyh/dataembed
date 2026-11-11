import { createElement, Fragment } from "react";
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import type { HostComponents, PluginHost } from "./app";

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

/** `object-1` (Companies), labelled by `makeAttribute({ slug: "name" })`; override what the test needs. */
export const makeObject = (overrides: Partial<CrmObject> = {}): CrmObject => ({
  approxRows: null,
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
  writeAccess: { delete: { allowed: true }, insert: { allowed: true }, update: { allowed: true } },
  ...overrides,
});

const plainText = (value: JsonValue | undefined) => {
  const text = z.string().safeParse(value);
  return text.success ? text.data : JSON.stringify(value ?? null);
};

const FAKE_COMPONENTS: HostComponents = {
  ActivityUndo: ({ entry }) => createElement(Fragment, null, entry.undo.state),
  AggregateChart: ({ input }) => createElement(Fragment, null, `Chart of ${input.object}`),
  AggregateStat: ({ label }) => createElement(Fragment, null, label),
  FieldInput: ({ value }) => createElement(Fragment, null, plainText(value)),
  FieldValue: ({ value }) => createElement(Fragment, null, plainText(value)),
  Link: ({ children }) => createElement(Fragment, null, children),
  NavLink: ({ children }) => createElement(Fragment, null, children),
  ReadFallback: ({ loading, read }) =>
    read.kind === "loading"
      ? (loading ?? null)
      : createElement(Fragment, null, read.failure.message),
  RecordLink: ({ children }) => createElement(Fragment, null, children),
  TimeAgo: ({ value }) => createElement(Fragment, null, value),
};

const noOrpc = new Proxy(
  {},
  {
    get: () => {
      throw new Error("fakeHost: pass orpc to read or write");
    },
  },
);

/** Components render children or plain text, `orpc` throws on use, actions are no-ops. */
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
