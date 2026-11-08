/**
 * Compile-time tests of the plugin API's types: typecheck compiles this file and nothing runs it.
 * Each `@ts-expect-error` is a binding or declaration the compiler must refuse; a directive whose
 * line compiles fails typecheck.
 */
import { lazy } from "react";
import { z } from "zod";

import { attributeRef } from "@repo/contract/crm/attribute-ref";

import type { AppBindings } from "./app";
import { definePluginApp, useHost } from "./app";
import type { DataSourceKindAppBinding } from "./contributions/data-source-kinds";
import type { FieldTypeAppBinding } from "./contributions/field-type-app";
import type { PanelContribution, PanelProps } from "./contributions/panels";
import type { ViewTypeProps } from "./contributions/view-types";
import { definePluginManifest } from "./manifest";
import { definePluginServer } from "./server";

const boardOptions = z.object({ groupBy: attributeRef({ types: ["select"] }) });
const fieldsOptions = z.object({ attributes: z.array(attributeRef()).default([]) });

const manifest = definePluginManifest({
  category: "views",
  contributes: {
    dataSourceKinds: [
      {
        capabilities: { ddl: false },
        connect: { credentials: z.object({ password: z.string() }) },
        connection: z.object({ kind: z.literal("test") }),
        description: "A test kind.",
        icon: "database",
        id: "test",
        title: "Test",
      },
    ],
    fieldTypes: [
      {
        description: "A score.",
        filterVariant: "number",
        icon: "star",
        id: "score",
        label: "Score",
        storage: { column: "numeric" },
      },
    ],
    panels: [
      { icon: "list", id: "fields", options: fieldsOptions, slot: "record.aside", title: "Fields" },
    ],
    templates: [{ description: "Sales.", id: "sales", objects: [], title: "Sales" }],
    viewTypes: [
      {
        description: "A board.",
        icon: "square-kanban",
        id: "board",
        options: boardOptions,
        title: "Board",
      },
    ],
  },
  description: "Exercises the plugin types.",
  icon: "shapes",
  id: "type-test",
  name: "Type test",
  requiresAnySecret: ["apiKey"],
  secrets: { apiKey: { label: "API key" } },
  settings: z.object({ maxResults: z.number().int().default(5) }),
  tier: "default",
});

type Bindings = AppBindings<typeof manifest>;

const Board = ({ options }: ViewTypeProps<typeof boardOptions>) => options?.groupBy ?? null;
const FieldsPanel = ({ options }: PanelProps<"record.aside", { attributes: string[] }>) =>
  options.attributes.join(", ");
const WrongBoard = ({ options }: { options: { groupBy: number } | null }) =>
  options?.groupBy ?? null;
const field: FieldTypeAppBinding = { grid: { defaultWidth: 120 } };
const kind: DataSourceKindAppBinding = {
  ConnectionDetails: () => null,
  ConnectionForm: () => null,
  summarize: () => null,
};

const dataSourceKinds = { test: kind };
const fieldTypes = { score: field };
const panels = { fields: { Component: FieldsPanel } };
const viewTypes = { board: { Component: Board } };

/** Every declared id bound: compiles. */
export const complete = definePluginApp(manifest, {
  dataSourceKinds,
  fieldTypes,
  panels,
  viewTypes,
});

// @ts-expect-error -- the declared view type "board" has no binding
export const missingViewType: Bindings = { dataSourceKinds, fieldTypes, panels };
// @ts-expect-error -- the declared panel "fields" has no binding
export const missingPanel: Bindings = { dataSourceKinds, fieldTypes, viewTypes };
// @ts-expect-error -- the declared field type "score" has no binding
export const missingFieldType: Bindings = { dataSourceKinds, panels, viewTypes };
// @ts-expect-error -- the connectable kind "test" has no binding
export const missingKind: Bindings = { fieldTypes, panels, viewTypes };

export const undeclaredId: Bindings = {
  dataSourceKinds,
  fieldTypes: {
    // @ts-expect-error -- "gauge" isn't a declared field type
    gauge: field,
    score: field,
  },
  panels,
  viewTypes,
};

export const mistypedOptions: Bindings = {
  dataSourceKinds,
  fieldTypes,
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- the board's options.groupBy is a string
      Component: WrongBoard,
    },
  },
};

export const loadedViewType: Bindings = {
  dataSourceKinds,
  fieldTypes,
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- a view type renders the page's tabs, so it binds as `Component`
      load: () => Promise.resolve(Board),
    },
  },
};

export const lazyViewType: Bindings = {
  dataSourceKinds,
  fieldTypes,
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- `lazy` loads on its first render too, whatever its type passes for
      Component: lazy(() => Promise.resolve({ default: Board })),
    },
  },
};

const coreFields = definePluginManifest({
  category: "data",
  contributes: {
    fieldTypes: [
      {
        description: "Text.",
        filterVariant: "text",
        icon: "type",
        id: "text",
        label: "Text",
        storage: { column: "text" },
      },
      {
        description: "A number.",
        filterVariant: "number",
        icon: "hash",
        id: "number",
        label: "Number",
        storage: { column: "numeric" },
      },
    ],
  },
  description: "Core field types.",
  icon: "shapes",
  id: "core-test",
  name: "Core test",
  tier: "core",
});

// @ts-expect-error -- the core type "number" has no binding
export const missingCoreType: AppBindings<typeof coreFields> = { fieldTypes: { text: field } };

const bare = definePluginManifest({
  category: "agents",
  description: "Declares nothing.",
  icon: "bot",
  id: "bare",
  name: "Bare",
  tier: "default",
});

export const panelsOnBare: AppBindings<typeof bare> = {
  // @ts-expect-error -- it declares no panels, so it binds none
  panels: {},
};

export const server = definePluginServer(manifest, (api) => {
  api.fieldTypes.bind("score", {});
  // @ts-expect-error -- "undeclared" isn't a declared field type
  api.fieldTypes.bind("undeclared", {});
  api.templates.bind("sales", { objects: [] });
  // @ts-expect-error -- "undeclared" isn't a declared template
  api.templates.bind("undeclared", { objects: [] });
  api.status.check(({ ctx }) => {
    const limit: number = ctx.settings.maxResults;
    // @ts-expect-error -- maxResults is a number
    const label: string = ctx.settings.maxResults;
    return Promise.resolve({ ready: limit > 0 && label !== "" });
  });
});

// @ts-expect-error -- `when` exists only on record-slot panels
export const homePanelWithWhen: PanelContribution = {
  icon: "house",
  id: "home-only",
  slot: "home.main",
  title: "Home only",
  when: { attributeTypes: ["select"] },
};

export const unknownSlot: PanelContribution = {
  icon: "house",
  id: "footer",
  // @ts-expect-error -- "home.footer" isn't a slot
  slot: "home.footer",
  title: "Footer",
};

export const unknownIcon: PanelContribution = {
  // @ts-expect-error -- "not-an-icon" isn't a shipped icon
  icon: "not-an-icon",
  id: "plain",
  slot: "home.main",
  title: "Plain",
};

export const undeclaredSecret = definePluginManifest({
  category: "data",
  description: "Needs a key it doesn't declare.",
  icon: "search",
  id: "secretive",
  name: "Secretive",
  // @ts-expect-error -- "otherKey" isn't a declared secret
  requiresAnySecret: ["otherKey"],
  secrets: { apiKey: { label: "API key" } },
  tier: "default",
});

/** The SDK's MutationMeta reaches plugin packages: a misspelt key is refused. */
export const useMisspeltMeta = () =>
  useHost().orpc.records.update.mutationOptions({
    // @ts-expect-error -- MutationMeta's key is `updated`
    meta: { update: [] },
  });
