import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { BUNDLED_APPS } from "@repo/bundled-plugins/app";
import { CHART_GROUP_TYPES, CHART_MEASURE_TYPES } from "@repo/bundled-plugins/core-views";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { CORE_FIELD_TYPES } from "@repo/contract/field/field-schema";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { describe, test } from "vitest";
import { z } from "zod";

import { ChartView } from "#/components/charts/chart-view.tsx";
import { DocumentsView } from "#/components/records/documents-view.tsx";
import { TableView } from "#/components/records/table-view.tsx";

import { appRegistry, createAppRegistry, PLUGIN_APPS } from "./registry.ts";

const MANIFESTS: readonly PluginManifest[] = BUNDLED_MANIFESTS;
const apps = new Map(Object.entries(PLUGIN_APPS));

const boundIds = (
  bindings: PluginAppDefinition["bindings"] | undefined,
  kind: "dataSourceTypes" | "panels" | "viewTypes",
) => Object.keys(bindings?.[kind] ?? {}).toSorted();

const declared = (declarations: readonly { id: string }[] | undefined) =>
  (declarations ?? []).map((declaration) => declaration.id).toSorted();

const PLUGINS_DIR = new URL("../../../../plugins/", import.meta.url);

const packageExportsSchema = z.object({ exports: z.record(z.string(), z.string()) });

describe("plugin app registry", () => {
  test("a plugin package exports ./app exactly when it has an app entry", () => {
    for (const [id, app] of Object.entries(BUNDLED_APPS)) {
      const { exports } = packageExportsSchema.parse(
        JSON.parse(readFileSync(new URL(`${id}/package.json`, PLUGINS_DIR), "utf-8")),
      );

      assert.equal(Boolean(exports["./app"]), app !== null, `${id} ./app`);
    }
  });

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
        boundIds(bindings, "viewTypes"),
        declared(contributes.viewTypes),
        manifest.id,
      );
      assert.deepEqual(boundIds(bindings, "panels"), declared(contributes.panels), manifest.id);
      assert.deepEqual(
        boundIds(bindings, "dataSourceTypes"),
        declared(contributes.dataSourceTypes),
        manifest.id,
      );
    }
  });

  test("finds a field type's UI by its id, every core type in the picker's order", () => {
    const reference = appRegistry.fieldType("record_reference");
    assert.ok(reference?.binding.Cell);
    assert.ok(reference.binding.ConfigForm);
    assert.ok(reference.binding.Editor);
    assert.equal(reference.binding.grid.defaultWidth, 180);
    assert.equal(appRegistry.fieldType("ai-fill/missing"), null);
    assert.deepEqual(
      appRegistry.fieldTypes.map((fieldType) => fieldType.type),
      [...CORE_FIELD_TYPES],
    );
  });

  test("binds every core type with an editor and a grid width", () => {
    for (const type of CORE_FIELD_TYPES) {
      const fieldType = appRegistry.fieldType(type);
      assert.ok(fieldType, type);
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
    assert.equal(appRegistry.actionForm("ai-fill", "run-column"), null);
    assert.equal(appRegistry.actionForm("missing", "find-records"), null);
  });

  test("binds the view types as their plugins' own components", () => {
    assert.equal(appRegistry.viewType("table")?.Component, TableView);
    const chart = appRegistry.viewType("chart");
    assert.ok(chart);
    assert.equal(chart.Component, ChartView);
    assert.deepEqual(chart.spec.fieldRefs.get("groupBy")?.types, CHART_GROUP_TYPES);
    assert.deepEqual(chart.spec.fieldRefs.get("measure")?.types, CHART_MEASURE_TYPES);
    assert.equal(appRegistry.viewType("documents")?.Component, DocumentsView);
    const board = appRegistry.viewType("kanban/board");
    assert.ok(board);
    assert.notEqual(board.Component, TableView);
    assert.equal(board.Component, apps.get("kanban")?.bindings.viewTypes?.board?.Component);
    assert.deepEqual(
      appRegistry.viewTypes.map((viewType) => viewType.type),
      ["table", "chart", "documents", "kanban/board"],
    );
    assert.deepEqual([...(board.spec.fieldRefs.get("groupBy")?.types ?? [])], ["select"]);
  });

  test("binds every bundled panel: core ones eagerly, the others lazily, each once", () => {
    for (const manifest of MANIFESTS) {
      for (const declaration of manifest.contributes.panels ?? []) {
        const id = contributionId(manifest, "panels", declaration.id);
        const binding = apps.get(manifest.id)?.bindings.panels?.[declaration.id];
        const panel = appRegistry.panel(id);
        assert.ok(binding && panel, id);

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

  test("binds the Postgres data source type", () => {
    assert.equal(appRegistry.dataSourceType?.title, "PostgreSQL");
    assert.ok("DataSourceForm" in appRegistry.dataSourceType.binding);
  });

  test("never throws: a declared id without a binding is simply absent", () => {
    const scoring = definePluginManifest({
      category: "data",
      contributes: {
        viewTypes: [
          {
            description: "A score board.",
            icon: "star",
            id: "score",
            options: z.object({}),
            title: "Score",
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
    assert.equal(registry.viewType("zz-scoring/score"), null);
    assert.deepEqual(registry.viewTypes, []);
  });
});
