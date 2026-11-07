import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { TableView } from "@/components/records/table-view";

import { appRegistry, createAppRegistry, PLUGIN_APPS } from "./registry";

const MANIFESTS: readonly PluginManifest[] = BUNDLED_MANIFESTS;
const apps = new Map(Object.entries(PLUGIN_APPS));

/** The ids one kind of a plugin's bindings names (the binding map's keys). */
const boundIds = (
  bindings: PluginAppDefinition["bindings"] | undefined,
  kind: "dataSourceKinds" | "fieldTypes" | "panels" | "viewTypes",
) => Object.keys(bindings?.[kind] ?? {}).toSorted();

/** The local ids a manifest declares of one kind. */
const declared = (declarations: readonly { id: string }[] | undefined) =>
  (declarations ?? []).map((declaration) => declaration.id).toSorted();

describe("plugin app registry", () => {
  test("lists every bundled plugin's app entry, the in-app table included", () => {
    assert.deepEqual(
      Object.keys(PLUGIN_APPS).toSorted(),
      MANIFESTS.map((manifest) => manifest.id).toSorted(),
    );
  });

  test("binds exactly the UI ids each manifest declares (the runtime twin of AppBindings)", () => {
    for (const manifest of MANIFESTS) {
      const bindings = apps.get(manifest.id)?.bindings;
      const { contributes } = manifest;
      assert.deepEqual(
        boundIds(bindings, "fieldTypes"),
        declared(contributes.fieldTypes),
        manifest.id,
      );
      assert.deepEqual(
        boundIds(bindings, "viewTypes"),
        declared(contributes.viewTypes),
        manifest.id,
      );
      assert.deepEqual(boundIds(bindings, "panels"), declared(contributes.panels), manifest.id);
      assert.deepEqual(
        boundIds(bindings, "dataSourceKinds"),
        declared(contributes.dataSourceKinds?.filter((kind) => kind.connect !== null)),
        manifest.id,
      );
    }
  });

  test("finds a field type's UI by its full id", () => {
    const ai = appRegistry.fieldType("ai-enrich/ai");
    assert.equal(ai?.pluginId, "ai-enrich");
    assert.ok(ai?.binding.Cell);
    assert.ok(ai.binding.ConfigForm);
    assert.ok(ai.binding.Editor);
    assert.equal(ai.binding.grid.defaultWidth, 220);
    assert.equal(appRegistry.fieldType("ai-enrich/missing"), null);
    assert.deepEqual(
      appRegistry.fieldTypes.map((fieldType) => fieldType.type),
      MANIFESTS.flatMap((manifest) =>
        (manifest.contributes.fieldTypes ?? []).map((declaration) =>
          contributionId(manifest, "fieldTypes", declaration.id),
        ),
      ),
    );
  });

  test("binds every core type under its bare id, with an editor and a grid width", () => {
    for (const type of CORE_ATTRIBUTE_TYPES) {
      const fieldType = appRegistry.fieldType(type);
      assert.equal(fieldType?.pluginId, "core-fields", type);
      assert.equal(fieldType.core, true, type);
      assert.ok(fieldType.binding.Editor, type);
      assert.ok(fieldType.binding.grid.defaultWidth > 0, type);
    }
    const reference = appRegistry.fieldType("record_reference")?.binding;
    assert.ok(reference?.Cell);
    assert.equal(reference.grid.editsInCell, true);
    assert.equal(appRegistry.fieldType("json")?.declaration.offered, false);
  });

  test("finds custom action forms, and nothing for schema-driven actions", () => {
    assert.ok(appRegistry.actionForm("web-search", "find-records"));
    assert.equal(appRegistry.actionForm("ai-enrich", "run-column"), null);
    assert.equal(appRegistry.actionForm("missing", "find-records"), null);
  });

  test("binds the view types as their plugins' own components", () => {
    assert.equal(appRegistry.viewType("table")?.Component, TableView);
    const board = appRegistry.viewType("kanban/board");
    assert.ok(board);
    assert.notEqual(board.Component, TableView);
    assert.equal(board.Component, apps.get("kanban")?.bindings.viewTypes?.board?.Component);
    assert.deepEqual(
      appRegistry.viewTypes.map((viewType) => viewType.type),
      ["table", "kanban/board"],
    );
    assert.deepEqual([...(board.spec.attributeRefs.get("groupBy")?.types ?? [])], ["select"]);
  });

  test("binds every bundled panel: core ones eagerly, the others lazily, each once", () => {
    for (const manifest of MANIFESTS) {
      for (const declaration of manifest.contributes.panels ?? []) {
        const id = contributionId(manifest, "panels", declaration.id);
        const binding = apps.get(manifest.id)?.bindings.panels?.[declaration.id];
        const panel = appRegistry.panel(id);
        assert.ok(binding && panel, id);
        assert.equal(panel.pluginId, manifest.id, id);
        if (manifest.tier === "core") {
          assert.ok("Component" in binding && panel.Component === binding.Component, id);
        } else {
          assert.ok("load" in binding, id);
        }
        assert.equal(appRegistry.panel(id)?.Component, panel.Component, id);
      }
    }
    assert.ok(appRegistry.panel("core-record/fields")?.OptionsForm);
    assert.ok(appRegistry.panel("ai-enrich/evidence"));
    assert.ok(appRegistry.panel("copilot/dock"));
  });

  test("an id no bundled plugin binds is null", () => {
    assert.equal(appRegistry.panel("core-record/missing"), null);
    assert.equal(appRegistry.viewType("kanban/missing"), null);
    assert.equal(appRegistry.dataSourceKind("missing"), null);
  });

  test("never throws: a declared id without a binding is simply absent", () => {
    const aiEnrich = MANIFESTS.find((manifest) => manifest.id === "ai-enrich");
    assert.ok(aiEnrich);
    const registry = createAppRegistry([aiEnrich], { "ai-enrich": null });
    assert.equal(registry.fieldType("ai-enrich/ai"), null);
    assert.deepEqual(registry.fieldTypes, []);
  });
});
