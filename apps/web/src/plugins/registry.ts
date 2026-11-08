/**
 * The app-side plugin registry: every bundled plugin's app bindings (`@repo/bundled-plugins/app`,
 * plus the in-app table, `core-views.tsx`), indexed by the full ids their manifests declare.
 * Whether a plugin is on in the workspace is server state (`plugins.list`); this only says what
 * UI a plugin ships for each of its contributions and actions.
 */
import { lazy } from "react";
import type { ComponentType } from "react";

import { BUNDLED_APPS } from "@repo/bundled-plugins/app";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import type { BundledId, InAppPluginId } from "@repo/bundled-plugins/manifests";
import { attributeRefFields } from "@repo/contract/crm/attribute-ref";
import type { ViewTypeSpec } from "@repo/contract/crm/view-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { ActionFormProps, PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { ComponentBinding } from "@repo/plugin-sdk/contributions/base";
import type { ConnectionFormAppBinding } from "@repo/plugin-sdk/contributions/connection-forms";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import type { FieldTypeContribution } from "@repo/plugin-sdk/contributions/field-types";
import type {
  HostPanelOptionsFormProps,
  HostPanelProps,
  PanelContribution,
} from "@repo/plugin-sdk/contributions/panels";
import type {
  HostViewTypeProps,
  ViewTypeContribution,
} from "@repo/plugin-sdk/contributions/view-types";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import type { z } from "zod";

import { coreViewsApp } from "./core-views";

const IN_APP_APPS = { "core-views": coreViewsApp } satisfies Record<
  InAppPluginId,
  PluginAppDefinition
>;

/** Every bundled plugin's app entry, by id: `null` for one with no UI of its own. */
export const PLUGIN_APPS = { ...BUNDLED_APPS, ...IN_APP_APPS } satisfies Record<
  BundledId,
  PluginAppDefinition | null
>;

export interface ClientFieldType {
  binding: FieldTypeAppBinding;
  core: boolean;
  declaration: FieldTypeContribution;
  pluginId: string;
  /** Full id. */
  type: string;
}

export interface ClientViewType {
  Component: ComponentType<HostViewTypeProps>;
  core: boolean;
  declaration: ViewTypeContribution;
  pluginId: string;
  spec: ViewTypeSpec;
  /** Full id. */
  type: string;
}

export interface ClientPanel {
  Component: ComponentType<HostPanelProps>;
  declaration: PanelContribution;
  /** Full id. */
  id: string;
  OptionsForm: ComponentType<HostPanelOptionsFormProps> | null;
  optionsSchema: z.ZodObject | null;
  pluginId: string;
}

/** The UI people connect a Postgres database with, and see where one connects. */
export interface ClientConnectionForm {
  binding: ConnectionFormAppBinding;
  id: string;
  title: string;
}

export interface AppRegistry {
  actionForm: (pluginId: string, actionId: string) => ComponentType<ActionFormProps> | null;
  /** The first bound connection form; null when no bundled plugin binds one. */
  connectionForm: ClientConnectionForm | null;
  fieldType: (type: string) => ClientFieldType | null;
  /** In bundled order (the field picker). */
  fieldTypes: readonly ClientFieldType[];
  panel: (id: string) => ClientPanel | null;
  viewType: (type: string) => ClientViewType | null;
  viewTypes: readonly ClientViewType[];
}

/** A binding's component: an eager one as is; a lazy one made once (`React.lazy`), when indexed. */
const componentOf = <P extends object>(binding: ComponentBinding<P>): ComponentType<P> => {
  if ("Component" in binding) {
    return binding.Component;
  }
  const { load } = binding;
  return lazy(async () => ({ default: await load() }));
};

type AppBindingsOf = PluginAppDefinition["bindings"] | undefined;

const fieldTypesOf = (manifest: PluginManifest, bindings: AppBindingsOf): ClientFieldType[] =>
  (manifest.contributes.fieldTypes ?? []).flatMap((declaration) => {
    const binding = bindings?.fieldTypes?.[declaration.id];
    return binding
      ? [
          {
            binding,
            core: manifest.tier === "core",
            declaration,
            pluginId: manifest.id,
            type: contributionId(manifest, "fieldTypes", declaration.id),
          },
        ]
      : [];
  });

const viewTypesOf = (manifest: PluginManifest, bindings: AppBindingsOf): ClientViewType[] =>
  (manifest.contributes.viewTypes ?? []).flatMap((declaration) => {
    const binding = bindings?.viewTypes?.[declaration.id];
    return binding
      ? [
          {
            Component: binding.Component,
            core: manifest.tier === "core",
            declaration,
            pluginId: manifest.id,
            spec: { attributeRefs: attributeRefFields(declaration.options) },
            type: contributionId(manifest, "viewTypes", declaration.id),
          },
        ]
      : [];
  });

const panelsOf = (manifest: PluginManifest, bindings: AppBindingsOf): ClientPanel[] =>
  (manifest.contributes.panels ?? []).flatMap((declaration) => {
    const binding = bindings?.panels?.[declaration.id];
    return binding
      ? [
          {
            Component: componentOf(binding),
            OptionsForm: binding.OptionsForm ?? null,
            declaration,
            id: contributionId(manifest, "panels", declaration.id),
            optionsSchema: declaration.options ?? null,
            pluginId: manifest.id,
          },
        ]
      : [];
  });

const connectionFormsOf = (
  manifest: PluginManifest,
  bindings: AppBindingsOf,
): ClientConnectionForm[] =>
  (manifest.contributes.connectionForms ?? []).flatMap((declaration) => {
    const binding = bindings?.connectionForms?.[declaration.id];
    return binding
      ? [
          {
            binding,
            id: contributionId(manifest, "connectionForms", declaration.id),
            title: declaration.title,
          },
        ]
      : [];
  });

/**
 * Pure and total: indexes the bindings, making each `load` binding's React.lazy once per id (an
 * eager `Component` is used as is). It never throws: a module-scope throw would fail every page's
 * hydration. registry.test.ts holds the bindings to the manifests (the runtime twin of AppBindings).
 */
export const createAppRegistry = (
  manifests: readonly PluginManifest[],
  apps: Readonly<Record<string, PluginAppDefinition | null>>,
): AppRegistry => {
  const appOf = new Map(Object.entries(apps));
  const bound = manifests.map((manifest) => ({
    bindings: appOf.get(manifest.id)?.bindings,
    manifest,
  }));
  const fieldTypes = bound.flatMap(({ bindings, manifest }) => fieldTypesOf(manifest, bindings));
  const viewTypes = bound.flatMap(({ bindings, manifest }) => viewTypesOf(manifest, bindings));
  const panels = new Map(
    bound.flatMap(({ bindings, manifest }) =>
      panelsOf(manifest, bindings).map((panel) => [panel.id, panel] as const),
    ),
  );
  const [connectionForm = null] = bound.flatMap(({ bindings, manifest }) =>
    connectionFormsOf(manifest, bindings),
  );
  const fieldTypeOf = new Map(fieldTypes.map((fieldType) => [fieldType.type, fieldType]));
  const viewTypeOf = new Map(viewTypes.map((viewType) => [viewType.type, viewType]));
  return {
    actionForm: (pluginId, actionId) =>
      appOf.get(pluginId)?.bindings.actionForms?.[actionId] ?? null,
    connectionForm,
    fieldType: (type) => fieldTypeOf.get(type) ?? null,
    fieldTypes,
    panel: (id) => panels.get(id) ?? null,
    viewType: (type) => viewTypeOf.get(type) ?? null,
    viewTypes,
  };
};

export const appRegistry = createAppRegistry(BUNDLED_MANIFESTS, PLUGIN_APPS);
