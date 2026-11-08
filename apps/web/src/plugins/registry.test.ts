import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { CHART_GROUP_TYPES, CHART_MEASURE_TYPES } from "@repo/bundled-plugins/core/core-views";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { CORE_ATTRIBUTE_TYPES } from "@repo/contract/crm/attribute-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

import { ChartView } from "@/components/charts/chart-view";
import { TableView } from "@/components/records/table-view";

import { appRegistry, createAppRegistry, PLUGIN_APPS } from "./registry";

const MANIFESTS: readonly PluginManifest[] = BUNDLED_MANIFESTS;
const apps = new Map(Object.entries(PLUGIN_APPS));

/** The ids one kind of a plugin's bindings names (the binding map's keys). */
const boundIds = (
  bindings: PluginAppDefinition["bindings"] | undefined,
  kind: "connectionForms" | "fieldTypes" | "panels" | "viewTypes",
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
        boundIds(bindings, "connectionForms"),
        declared(contributes.connectionForms),
        manifest.id,
      );
    }
  });

  test("finds a field type's UI by its full id", () => {
    const reference = appRegistry.fieldType("record_reference");
    assert.equal(reference?.pluginId, "core-fields");
    assert.ok(reference?.binding.Cell);
    assert.ok(reference.binding.ConfigForm);
    assert.ok(reference.binding.Editor);
    assert.equal(reference.binding.grid.defaultWidth, 180);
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
    const chart = appRegistry.viewType("chart");
    assert.ok(chart);
    assert.equal(chart.Component, ChartView);
    assert.deepEqual(chart.spec.attributeRefs.get("groupBy")?.types, CHART_GROUP_TYPES);
    assert.deepEqual(chart.spec.attributeRefs.get("measure")?.types, CHART_MEASURE_TYPES);
    const board = appRegistry.viewType("kanban/board");
    assert.ok(board);
    assert.notEqual(board.Component, TableView);
    assert.equal(board.Component, apps.get("kanban")?.bindings.viewTypes?.board?.Component);
    assert.deepEqual(
      appRegistry.viewTypes.map((viewType) => viewType.type),
      ["table", "chart", "kanban/board"],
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
    assert.ok(appRegistry.panel("copilot/dock"));
  });

  test("an id no bundled plugin binds is null", () => {
    assert.equal(appRegistry.panel("core-record/missing"), null);
    assert.equal(appRegistry.viewType("kanban/missing"), null);
  });

  test("binds the Postgres connection form", () => {
    assert.equal(appRegistry.connectionForm?.title, "PostgreSQL");
    assert.ok(appRegistry.connectionForm.binding.ConnectionForm);
  });

  test("never throws: a declared id without a binding is simply absent", () => {
    const scoring = definePluginManifest({
      category: "data",
      contributes: {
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
      },
      description: "A plugin with no app entry.",
      icon: "box",
      id: "zz-scoring",
      name: "Scoring",
      tier: "default",
    });
    const registry = createAppRegistry([scoring], { "zz-scoring": null });
    assert.equal(registry.fieldType("zz-scoring/score"), null);
    assert.deepEqual(registry.fieldTypes, []);
  });
});
