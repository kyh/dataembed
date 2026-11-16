// Compile-time only: typecheck compiles this and nothing runs it. Each `@ts-expect-error` marks code
// the compiler must refuse, so a line that compiles fails typecheck.
import { lazy } from "react";
import { z } from "zod";

import { attributeRef } from "@repo/contract/crm/attribute-ref";

import type { AppBindings } from "./app";
import { definePluginApp, useHost } from "./app";
import type { ConnectionFormAppBinding } from "./contributions/connection-forms";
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
const form: ConnectionFormAppBinding = {
  ConnectionDetails: () => null,
  ConnectionForm: () => null,
  summarize: () => null,
};

const connectionForms = { test: form };
const panels = { fields: { Component: FieldsPanel } };
const viewTypes = { board: { Component: Board } };

export const complete = definePluginApp(manifest, {
  connectionForms,
  panels,
  viewTypes,
});

// @ts-expect-error -- the declared view type "board" has no binding
export const missingViewType: Bindings = { connectionForms, panels };
// @ts-expect-error -- the declared panel "fields" has no binding
export const missingPanel: Bindings = { connectionForms, viewTypes };
// @ts-expect-error -- the declared connection form "test" has no binding
export const missingConnectionForm: Bindings = { panels, viewTypes };

export const undeclaredId: Bindings = {
  connectionForms,
  panels: {
    ...panels,
    // @ts-expect-error -- "gauge" isn't a declared panel
    gauge: { Component: FieldsPanel },
  },
  viewTypes,
};

export const mistypedOptions: Bindings = {
  connectionForms,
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
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- `lazy` loads on its first render too, whatever its type passes for
      Component: lazy(() => Promise.resolve({ default: Board })),
    },
  },
};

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

const sales = { sql: "" };

export const server = definePluginServer(manifest, {
  actions: {
    echo: {
      description: "Echoes its input.",
      execute: ({ input }) => {
        const text: string = input.text;
        // @ts-expect-error -- its input has no count
        const count: number = input.count;
        return Promise.resolve({ data: `${text} ${count}`, kind: "result" });
      },
      icon: "list",
      input: z.object({ text: z.string() }),
      target: "workspace",
      title: "Echo",
    },
    object: {
      description: "Runs on an object.",
      execute: ({ target }) => {
        // @ts-expect-error -- an object action has no records
        const recordIds: unknown = target.recordIds;
        return Promise.resolve({ data: String(recordIds), kind: "result" });
      },
      icon: "box",
      input: z.object({}),
      target: "object",
      title: "Object",
    },
    records: {
      description: "Reads its target.",
      execute: ({ target }) => {
        const first: string = target.recordIds[0];
        return Promise.resolve({ data: `${first} ${target.object.id}`, kind: "result" });
      },
      icon: "list",
      input: z.object({}),
      target: "records",
      title: "Records",
    },
    workspace: {
      description: "Runs on the workspace.",
      execute: ({ target }) => {
        // @ts-expect-error -- a workspace action has no object
        const object: unknown = target.object;
        return Promise.resolve({ data: String(object), kind: "result" });
      },
      icon: "house",
      input: z.object({}),
      target: "workspace",
      title: "Workspace",
    },
  },
  instructions: ({ ctx }) => {
    const limit: number = ctx.settings.maxResults;
    // @ts-expect-error -- maxResults is a number
    const label: string = ctx.settings.maxResults;
    return Promise.resolve(`${label} ${limit}`);
  },
  samples: { sales },
});

// @ts-expect-error -- the declared sample "sales" has no binding
export const missingSample = definePluginServer(manifest, { samples: {} });

export const undeclaredSample = definePluginServer(manifest, {
  // @ts-expect-error -- "pipeline" isn't a declared sample
  samples: { pipeline: sales, sales },
});

// @ts-expect-error -- it declares no samples, so it binds none
export const samplesOnBare = definePluginServer(bare, { samples: {} });

const noop = {
  description: "Does nothing.",
  execute: () => Promise.resolve({ kind: "result" as const }),
  icon: "box" as const,
  input: z.object({}),
  target: "workspace" as const,
  title: "Noop",
};

export const actionTwice = definePluginServer(bare, {
  // @ts-expect-error -- an action's key is its id, so one id is one action
  actions: { noop, noop }, // oxlint-disable-line no-dupe-keys -- the duplicate is the case refused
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

/** A stream has no query to bypass, so its `call` stays. */
export const useStreamCall = () => useHost().orpc.agent.threadEvents.call;
