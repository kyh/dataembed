// Compile-time only: typecheck compiles this and nothing runs it. Each `@ts-expect-error` marks code
// the compiler must refuse, so a line that compiles fails typecheck.
import { lazy } from "react";
import { z } from "zod";

import { attributeRef } from "@repo/contract/crm/attribute-ref";

import type { AppBindings } from "./app";
import { definePluginApp, useHost } from "./app";
import type { ConnectionFormAppBinding } from "./contributions/connection-forms";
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
    connectionForms: [{ description: "A test form.", icon: "database", id: "test", title: "Test" }],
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
    samples: [{ description: "Sales.", icon: "database", id: "sales", tables: [], title: "Sales" }],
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
const form: ConnectionFormAppBinding = {
  ConnectionDetails: () => null,
  ConnectionForm: () => null,
  summarize: () => null,
};

const connectionForms = { test: form };
const fieldTypes = { score: field };
const panels = { fields: { Component: FieldsPanel } };
const viewTypes = { board: { Component: Board } };

export const complete = definePluginApp(manifest, {
  connectionForms,
  fieldTypes,
  panels,
  viewTypes,
});

// @ts-expect-error -- the declared view type "board" has no binding
export const missingViewType: Bindings = { connectionForms, fieldTypes, panels };
// @ts-expect-error -- the declared panel "fields" has no binding
export const missingPanel: Bindings = { connectionForms, fieldTypes, viewTypes };
// @ts-expect-error -- the declared field type "score" has no binding
export const missingFieldType: Bindings = { connectionForms, panels, viewTypes };
// @ts-expect-error -- the declared connection form "test" has no binding
export const missingConnectionForm: Bindings = { fieldTypes, panels, viewTypes };

export const undeclaredId: Bindings = {
  connectionForms,
  fieldTypes: {
    // @ts-expect-error -- "gauge" isn't a declared field type
    gauge: field,
    score: field,
  },
  panels,
  viewTypes,
};

export const mistypedOptions: Bindings = {
  connectionForms,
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
  connectionForms,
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
  connectionForms,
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
  api.samples.bind("sales", { sql: "" });
  // @ts-expect-error -- "undeclared" isn't a declared sample
  api.samples.bind("undeclared", { sql: "" });
  api.instructions.contribute(({ ctx }) => {
    const limit: number = ctx.settings.maxResults;
    // @ts-expect-error -- maxResults is a number
    const label: string = ctx.settings.maxResults;
    return Promise.resolve(`${label} ${limit}`);
  });
  api.actions.register({
    description: "Reads its target.",
    execute: ({ target }) => {
      const first: string = target.recordIds[0];
      return Promise.resolve({ data: `${first} ${target.object.id}`, kind: "result" });
    },
    icon: "list",
    id: "records",
    input: z.object({}),
    target: "records",
    title: "Records",
  });
  api.actions.register({
    description: "Runs on the workspace.",
    execute: ({ target }) => {
      // @ts-expect-error -- a workspace action has no object
      const object: unknown = target.object;
      return Promise.resolve({ data: String(object), kind: "result" });
    },
    icon: "house",
    id: "workspace",
    input: z.object({}),
    target: "workspace",
    title: "Workspace",
  });
  api.actions.register({
    description: "Runs on an object.",
    execute: ({ target }) => {
      // @ts-expect-error -- an object action has no records
      const recordIds: unknown = target.recordIds;
      return Promise.resolve({ data: String(recordIds), kind: "result" });
    },
    icon: "box",
    id: "object",
    input: z.object({}),
    target: "object",
    title: "Object",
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

/** The SDK's MutationMeta reaches plugin packages: a misspelt key is refused. */
export const useMisspeltMeta = () =>
  useHost().orpc.records.update.mutationOptions({
    // @ts-expect-error -- MutationMeta's key is `updated`
    meta: { update: [] },
  });

/** A raw call would bypass the mutation cache, so the host's utils have none. */
export const useRawCall = () =>
  // @ts-expect-error -- a procedure's utils carry no `call`: a write is `mutationOptions()`
  useHost().orpc.records.update.call;
