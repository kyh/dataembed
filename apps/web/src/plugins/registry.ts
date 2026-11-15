// What UI each bundled plugin ships; whether it's on is server state (`plugins.list`).
import { lazy } from "react";
import type { ComponentType } from "react";

import { BUNDLED_APPS, CORE_FIELD_BINDINGS } from "@repo/bundled-plugins/app";
import type { FieldTypeDeclaration } from "@repo/bundled-plugins/field-types";
import { FIELD_TYPES } from "@repo/bundled-plugins/field-types";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import type { BundledId, InAppPluginId } from "@repo/bundled-plugins/manifests";
import { attributeRefFields } from "@repo/contract/crm/attribute-ref";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import type { AttributeType } from "@repo/contract/crm/attribute-schema";
import type { ViewTypeSpec } from "@repo/contract/crm/view-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { ActionFormProps, PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { ComponentBinding } from "@repo/plugin-sdk/contributions/base";
import type { ConnectionFormAppBinding } from "@repo/plugin-sdk/contributions/connection-forms";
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
  declaration: FieldTypeDeclaration;
  type: AttributeType;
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
  /** Full id. */
  id: string;
  OptionsForm: ComponentType<HostPanelOptionsFormProps> | null;
  optionsSchema: z.ZodObject | null;
}

interface ClientConnectionForm {
  binding: ConnectionFormAppBinding;
  id: string;
  title: string;
}

export interface AppRegistry {
  actionForm: (pluginId: string, actionId: string) => ComponentType<ActionFormProps> | null;
  connectionForm: ClientConnectionForm | null;
  fieldType: (type: string) => ClientFieldType | null;
  /** In `CORE_ATTRIBUTE_TYPES` order (the field picker). */
  fieldTypes: readonly ClientFieldType[];
  panel: (id: string) => ClientPanel | null;
  viewType: (type: string) => ClientViewType | null;
  viewTypes: readonly ClientViewType[];
}

const componentOf = <P extends object>(binding: ComponentBinding<P>): ComponentType<P> => {
  if ("Component" in binding) {
    return binding.Component;
  }
  const { load } = binding;
  return lazy(async () => ({ default: await load() }));
};

type AppBindingsOf = PluginAppDefinition["bindings"] | undefined;

/** Each declaration its plugin's app binds, as `entry` builds it; one it doesn't bind is left out. */
const boundEach = <D extends { id: string }, B, E>(
  declarations: readonly D[] | undefined,
  bindings: Readonly<Record<string, B>> | undefined,
  entry: (declaration: D, binding: B) => E,
): E[] =>
  (declarations ?? []).flatMap((declaration) => {
    const binding = bindings?.[declaration.id];
    return binding ? [entry(declaration, binding)] : [];
  });

const viewTypesOf = (manifest: PluginManifest, bindings: AppBindingsOf): ClientViewType[] =>
  boundEach(manifest.contributes.viewTypes, bindings?.viewTypes, (declaration, binding) => ({
    Component: binding.Component,
    declaration,
    pluginId: manifest.id,
    spec: { attributeRefs: attributeRefFields(declaration.options) },
    type: contributionId(manifest, "viewTypes", declaration.id),
  }));

const panelsOf = (manifest: PluginManifest, bindings: AppBindingsOf): ClientPanel[] =>
  boundEach(manifest.contributes.panels, bindings?.panels, (declaration, binding) => ({
    Component: componentOf(binding),
    OptionsForm: binding.OptionsForm ?? null,
    id: contributionId(manifest, "panels", declaration.id),
    optionsSchema: declaration.options ?? null,
  }));

const connectionFormsOf = (
  manifest: PluginManifest,
  bindings: AppBindingsOf,
): ClientConnectionForm[] =>
  boundEach(
    manifest.contributes.connectionForms,
    bindings?.connectionForms,
    (declaration, binding) => ({
      binding,
      id: contributionId(manifest, "connectionForms", declaration.id),
      title: declaration.title,
    }),
  );

const fieldTypes = CORE_ATTRIBUTE_TYPES.map((type): ClientFieldType => ({
  binding: CORE_FIELD_BINDINGS[type],
  declaration: FIELD_TYPES[type],
  type,
}));
const fieldTypeOf = new Map<string, ClientFieldType>(
  fieldTypes.map((fieldType) => [fieldType.type, fieldType]),
);

/**
 * Never throws: a module-scope throw would fail every page's hydration. Each `load` binding's
 * React.lazy is made once per id. registry.test.ts holds the bindings to the manifests.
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
  const viewTypes = bound.flatMap(({ bindings, manifest }) => viewTypesOf(manifest, bindings));
  const panels = new Map(
    bound.flatMap(({ bindings, manifest }) =>
      panelsOf(manifest, bindings).map((panel) => [panel.id, panel] as const),
    ),
  );
  const [connectionForm = null] = bound.flatMap(({ bindings, manifest }) =>
    connectionFormsOf(manifest, bindings),
  );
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
