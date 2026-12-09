import { fieldRef } from "@repo/contract/field/field-ref";
import { lazy } from "react";
import { z } from "zod";

import type { AppBindings } from "./app.ts";
import { definePluginApp, useHost } from "./app.ts";
import type { DataSourceTypeAppBinding } from "./contributions/data-source-types.ts";
import type { PanelContribution, PanelProps } from "./contributions/panels.ts";
import type { ViewTypeProps } from "./contributions/view-types.ts";
import { definePluginManifest } from "./manifest.ts";
import { definePluginServer } from "./server.ts";

const boardOptions = z.object({ groupBy: fieldRef({ types: ["select"] }) });
const fieldsOptions = z.object({ fields: z.array(fieldRef()).default([]) });

const manifest = definePluginManifest({
  category: "views",
  contributes: {
    dataSourceTypes: [
      { description: "A test data source type.", icon: "database", id: "test", title: "Test" },
    ],
    panels: [
      {
        icon: "list",
        id: "fields",
        options: fieldsOptions,
        place: "record.side",
        title: "Fields",
      },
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

const FieldsPanel = ({ options }: PanelProps<"record.side", { fields: string[] }>) =>
  options.fields.join(", ");

const WrongBoard = ({ options }: { options: { groupBy: number } | null }) =>
  options?.groupBy ?? null;

const dataSourceType: DataSourceTypeAppBinding = {
  DataSourceDetails: () => null,
  DataSourceForm: () => null,
  summarize: () => null,
};

const dataSourceTypes = { test: dataSourceType };
const panels = { fields: { Component: FieldsPanel } };
const viewTypes = { board: { Component: Board } };

export const complete = definePluginApp(manifest, {
  dataSourceTypes,
  panels,
  viewTypes,
});

// @ts-expect-error -- the declared view type "board" has no binding
export const missingViewType: Bindings = { dataSourceTypes, panels };

// @ts-expect-error -- the declared panel "fields" has no binding
export const missingPanel: Bindings = { dataSourceTypes, viewTypes };

// @ts-expect-error -- the declared data source type "test" has no binding
export const missingDataSourceType: Bindings = { panels, viewTypes };

export const undeclaredId: Bindings = {
  dataSourceTypes,
  panels: {
    ...panels,
    // @ts-expect-error -- "gauge" isn't a declared panel
    gauge: { Component: FieldsPanel },
  },
  viewTypes,
};

export const mistypedOptions: Bindings = {
  dataSourceTypes,
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- the board's options.groupBy is a string
      Component: WrongBoard,
    },
  },
};

export const loadedViewType: Bindings = {
  dataSourceTypes,
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- a view type renders the page's tabs, so it binds as `Component`
      load: async () => await Promise.resolve(Board),
    },
  },
};

export const lazyViewType: Bindings = {
  dataSourceTypes,
  panels,
  viewTypes: {
    board: {
      // @ts-expect-error -- `lazy` loads on its first render too, whatever its type passes for
      Component: lazy(async () => await Promise.resolve({ default: Board })),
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
      execute: async ({ input }) => {
        const text: string = input.text;
        // @ts-expect-error -- its input has no count
        const { count }: { count: number } = input;

        return await Promise.resolve({ data: `${text}${count}`, kind: "result" });
      },
      icon: "list",
      input: z.object({ text: z.string() }),
      target: "workspace",
      title: "Echo",
    },
    object: {
      description: "Runs on an object.",
      execute: async ({ target }) => {
        // @ts-expect-error -- an object action has no records
        const recordIds: unknown = target.recordIds;

        return await Promise.resolve({ data: String(recordIds), kind: "result" });
      },
      icon: "box",
      input: z.object({}),
      target: "object",
      title: "Object",
    },
    records: {
      description: "Reads its target.",
      execute: async ({ target }) => {
        const first: string = target.recordIds[0];

        return await Promise.resolve({ data: `${first} ${target.object.id}`, kind: "result" });
      },
      icon: "list",
      input: z.object({}),
      target: "records",
      title: "Records",
    },
    workspace: {
      description: "Runs on the workspace.",
      execute: async ({ target }) => {
        // @ts-expect-error -- a workspace action has no object
        const object: unknown = target.object;

        return await Promise.resolve({ data: String(object), kind: "result" });
      },
      icon: "house",
      input: z.object({}),
      target: "workspace",
      title: "Workspace",
    },
  },
  instructions: async ({ ctx }) => {
    const limit: number = ctx.settings.maxResults;
    // @ts-expect-error -- maxResults is a number
    const label: string = ctx.settings.maxResults;

    return await Promise.resolve(`${label} ${limit}`);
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
  execute: async () => await Promise.resolve({ kind: "result" as const }),
  icon: "box" as const,
  input: z.object({}),
  target: "workspace" as const,
  title: "Noop",
};

export const actionTwice = definePluginServer(bare, {
  // @ts-expect-error -- an action's key is its id, so one id is one action
  actions: { noop, noop }, // oxlint-disable-line no-dupe-keys -- the duplicate is the case refused
});

// @ts-expect-error -- `when` exists only on record-place panels
export const homePanelWithWhen: PanelContribution = {
  icon: "house",
  id: "home-only",
  place: "home",
  title: "Home only",
  when: { fieldTypes: ["select"] },
};

export const unknownPlace: PanelContribution = {
  icon: "house",
  id: "footer",
  // @ts-expect-error -- "home.footer" isn't a place
  place: "home.footer",
  title: "Footer",
};

export const unknownIcon: PanelContribution = {
  // @ts-expect-error -- "not-an-icon" isn't a shipped icon
  icon: "not-an-icon",
  id: "plain",
  place: "home",
  title: "Plain",
};

/** The SDK's MutationMeta reaches plugin packages: a misspelt key is refused. */
export const useMisspeltMeta = () =>
  useHost().orpc.records.update.mutationOptions({
    // @ts-expect-error -- MutationMeta's key is `updated`
    meta: { update: [] },
  });

/** A raw call would bypass the mutation cache, so the host's utils have none. */
export const useRawCall = () => {
  const { update } = useHost().orpc.records;
  // @ts-expect-error -- a procedure's utils carry no `call`: a write is `mutationOptions()`
  const { call }: { call: unknown } = update;

  return call;
};

/** A stream has no query to bypass, so its `call` stays. */
export const useStreamCall = () => useHost().orpc.threads.events.call;
