import { BUNDLED_APPS, CORE_FIELD_BINDINGS } from "@repo/bundled-plugins/app";
import type { FieldTypeDeclaration } from "@repo/bundled-plugins/field-types";
import { FIELD_TYPES } from "@repo/bundled-plugins/field-types";
import { fieldRefOptions } from "@repo/contract/field/field-ref";
import type { FieldType } from "@repo/contract/field/field-schema";
import { CORE_FIELD_TYPES } from "@repo/contract/field/field-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { ComponentBinding } from "@repo/plugin-sdk/contributions/base";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";
import { lazy } from "react";

const componentOf = <P extends object>(binding: ComponentBinding<P>) => {
  if ("Component" in binding) {
    return binding.Component;
  }

  const { load } = binding;

  return lazy(async () => ({ default: await load() }));
};

const boundEach = <D extends { id: string }, B, E>(
  declarations: readonly D[] | undefined,
  bindings: Readonly<Record<string, B>> | undefined,
  entry: (declaration: D, binding: B) => E,
) =>
  (declarations ?? []).flatMap((declaration) => {
    const binding = bindings?.[declaration.id];

    return binding === undefined ? [] : [entry(declaration, binding)];
  });

const viewTypesOf = ({ manifest, bindings }: PluginAppDefinition) =>
  boundEach(manifest.contributes.viewTypes, bindings.viewTypes, (declaration, binding) => ({
    Component: binding.Component,
    declaration,
    pluginId: manifest.id,
    pluginName: manifest.name,
    spec: { fieldRefs: fieldRefOptions(declaration.options) },
    type: contributionId(manifest, "viewTypes", declaration.id),
  }));

const panelsOf = ({ manifest, bindings }: PluginAppDefinition) =>
  boundEach(manifest.contributes.panels, bindings.panels, (declaration, binding) => ({
    Component: componentOf(binding),
    OptionsForm: binding.OptionsForm ?? null,
    id: contributionId(manifest, "panels", declaration.id),
    opensAt: binding.opensAt ?? null,
    optionsSchema: declaration.options ?? null,
  }));

const dataSourceTypesOf = ({ manifest, bindings }: PluginAppDefinition) =>
  boundEach(
    manifest.contributes.dataSourceTypes,
    bindings.dataSourceTypes,
    (declaration, binding) => ({
      binding,
      core: manifest.tier === "core",
      pluginId: manifest.id,
      id: contributionId(manifest, "dataSourceTypes", declaration.id),
      title: declaration.title,
    }),
  );

export interface ClientFieldType {
  binding: FieldTypeAppBinding;
  declaration: FieldTypeDeclaration;
  type: FieldType;
}

const fieldTypes = CORE_FIELD_TYPES.map<ClientFieldType>((type) => ({
  binding: CORE_FIELD_BINDINGS[type],
  declaration: FIELD_TYPES[type],
  type,
}));

const fieldTypeOf = new Map<string, ClientFieldType>(
  fieldTypes.map((field) => [field.type, field]),
);

// WARNING: never throws, as a module-scope throw would fail every page's hydration.
const apps = Object.values(BUNDLED_APPS).filter((app) => app !== null);
const appOf = new Map<string, PluginAppDefinition>(apps.map((app) => [app.manifest.id, app]));
const viewTypes = apps.flatMap(viewTypesOf);

export type ClientViewType = (typeof viewTypes)[number];

const viewTypeOf = new Map(viewTypes.map((view) => [view.type, view]));
const panels = new Map(apps.flatMap(panelsOf).map((panel) => [panel.id, panel]));
const dataSourceTypes = apps.flatMap(dataSourceTypesOf);

export const appRegistry = {
  actionForm: (pluginId: string, actionId: string) =>
    appOf.get(pluginId)?.bindings.actionForms?.[actionId] ?? null,
  dataSourceTypes,
  dataSourceType: (id: string) => dataSourceTypes.find((form) => form.id === id) ?? null,
  fieldType: (type: string) => fieldTypeOf.get(type) ?? null,
  fieldTypes,
  panel: (id: string) => panels.get(id) ?? null,
  viewType: (type: string) => viewTypeOf.get(type) ?? null,
  viewTypes,
};
