import { BUNDLED_APPS, CORE_FIELD_BINDINGS } from "@repo/bundled-plugins/app";
import type { FieldTypeDeclaration } from "@repo/bundled-plugins/field-types";
import { FIELD_TYPES } from "@repo/bundled-plugins/field-types";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import type { BundledId, InAppPluginId } from "@repo/bundled-plugins/manifests";
import { fieldRefOptions } from "@repo/contract/field/field-ref";
import { CORE_FIELD_TYPES } from "@repo/contract/field/field-schema";
import type { FieldType } from "@repo/contract/field/field-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { ViewTypeSpec } from "@repo/contract/view/view-schema";
import type { ActionFormProps, PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { ComponentBinding } from "@repo/plugin-sdk/contributions/base";
import type { DataSourceTypeAppBinding } from "@repo/plugin-sdk/contributions/data-source-types";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import type {
  HostPanelOptionsFormProps,
  HostPanelProps,
} from "@repo/plugin-sdk/contributions/panels";
import type {
  HostViewTypeProps,
  ViewTypeContribution,
} from "@repo/plugin-sdk/contributions/view-types";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import { lazy } from "react";
import type { ComponentType } from "react";
import type { z } from "zod";

import { coreViewsApp } from "./core-views.tsx";

// oxlint-disable-next-line typescript/no-generated-empty-object-type -- the table and documents views take no options: their schemas are z.object({}), whose output zod types as {}, and stored options with stray keys must keep stripping, not fail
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
  declaration: FieldTypeDeclaration;
  type: FieldType;
}

export interface ClientViewType {
  Component: ComponentType<HostViewTypeProps>;
  declaration: ViewTypeContribution;
  pluginId: string;
  spec: ViewTypeSpec;
  /** Full id. */
  type: string;
}

interface ClientPanel {
  Component: ComponentType<HostPanelProps>;
  id: string;
  OptionsForm: ComponentType<HostPanelOptionsFormProps> | null;
  opensAt: ((page: { pathname: string; slug: string }) => boolean) | null;
  optionsSchema: z.ZodObject | null;
}

interface ClientDataSourceType {
  binding: DataSourceTypeAppBinding;
  id: string;
  title: string;
}

interface AppRegistry {
  actionForm: (pluginId: string, actionId: string) => ComponentType<ActionFormProps> | null;
  dataSourceType: ClientDataSourceType | null;
  fieldType: (type: string) => ClientFieldType | null;
  fieldTypes: readonly ClientFieldType[];
  panel: (id: string) => ClientPanel | null;
  viewType: (type: string) => ClientViewType | null;
  viewTypes: readonly ClientViewType[];
}

const componentOf = <P extends object>(binding: ComponentBinding<P>) => {
  if ("Component" in binding) {
    return binding.Component;
  }

  const { load } = binding;

  return lazy(async () => ({ default: await load() }));
};

type AppBindingsOf = PluginAppDefinition["bindings"] | undefined;

const boundEach = <D extends { id: string }, B, E>(
  declarations: readonly D[] | undefined,
  bindings: Readonly<Record<string, B>> | undefined,
  entry: (declaration: D, binding: B) => E,
) =>
  (declarations ?? []).flatMap((declaration) => {
    const binding = bindings?.[declaration.id];

    return binding === undefined ? [] : [entry(declaration, binding)];
  });

const viewTypesOf = (manifest: PluginManifest, bindings: AppBindingsOf) =>
  boundEach(manifest.contributes.viewTypes, bindings?.viewTypes, (declaration, binding) => ({
    Component: binding.Component,
    declaration,
    pluginId: manifest.id,
    spec: { fieldRefs: fieldRefOptions(declaration.options) },
    type: contributionId(manifest, "viewTypes", declaration.id),
  }));

const panelsOf = (manifest: PluginManifest, bindings: AppBindingsOf) =>
  boundEach(manifest.contributes.panels, bindings?.panels, (declaration, binding) => ({
    Component: componentOf(binding),
    OptionsForm: binding.OptionsForm ?? null,
    id: contributionId(manifest, "panels", declaration.id),
    opensAt: binding.opensAt ?? null,
    optionsSchema: declaration.options ?? null,
  }));

const dataSourceTypesOf = (manifest: PluginManifest, bindings: AppBindingsOf) =>
  boundEach(
    manifest.contributes.dataSourceTypes,
    bindings?.dataSourceTypes,
    (declaration, binding) => ({
      binding,
      id: contributionId(manifest, "dataSourceTypes", declaration.id),
      title: declaration.title,
    }),
  );

const fieldTypes = CORE_FIELD_TYPES.map<ClientFieldType>((type) => ({
  binding: CORE_FIELD_BINDINGS[type],
  declaration: FIELD_TYPES[type],
  type,
}));

const fieldTypeOf = new Map<string, ClientFieldType>(
  fieldTypes.map((fieldType) => [fieldType.type, fieldType]),
);

/**
 * Never throws: a module-scope throw would fail every page's hydration. Each `load` binding's
 * React.lazy is made once per id. registry.test.tsx holds the bindings to the manifests.
 */
export const createAppRegistry = (
  manifests: readonly PluginManifest[],
  apps: Readonly<Record<string, PluginAppDefinition | null>>,
) => {
  const appOf = new Map(Object.entries(apps));

  const bound = manifests.map((manifest) => ({
    bindings: appOf.get(manifest.id)?.bindings,
    manifest,
  }));

  const viewTypes = bound.flatMap(({ bindings, manifest }) => viewTypesOf(manifest, bindings));

  const panels = new Map(
    bound.flatMap(({ bindings, manifest }) =>
      panelsOf(manifest, bindings).map((panel) => [panel.id, panel] as const),
    ),
  );

  const [dataSourceType = null] = bound.flatMap(({ bindings, manifest }) =>
    dataSourceTypesOf(manifest, bindings),
  );

  const viewTypeOf = new Map(viewTypes.map((viewType) => [viewType.type, viewType]));

  return {
    actionForm: (pluginId, actionId) =>
      appOf.get(pluginId)?.bindings.actionForms?.[actionId] ?? null,
    dataSourceType,
    fieldType: (type) => fieldTypeOf.get(type) ?? null,
    fieldTypes,
    panel: (id) => panels.get(id) ?? null,
    viewType: (type) => viewTypeOf.get(type) ?? null,
    viewTypes,
  } satisfies AppRegistry;
};

export const appRegistry = createAppRegistry(BUNDLED_MANIFESTS, PLUGIN_APPS);
