import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { z } from "zod";

import { contributionId, TYPE_KINDS } from "@repo/contract/plugin/type-id";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { BUNDLED_MANIFESTS, IN_APP_PLUGIN_IDS } from "./manifests";

/** The bundled manifests as the registries read them: every kind of contribution optional. */
const MANIFESTS: readonly PluginManifest[] = BUNDLED_MANIFESTS;

/** Every full id of one kind the bundled plugins declare, in bundled order. */
const fullIds = (kind: "dataSourceKinds" | "fieldTypes" | "panels" | "templates" | "viewTypes") =>
  MANIFESTS.flatMap((manifest) =>
    (manifest.contributes[kind] ?? []).map((declared) =>
      contributionId(manifest, kind, declared.id),
    ),
  );

describe("bundled plugins", () => {
  test("ids are unique, listed core first", () => {
    const ids = BUNDLED_MANIFESTS.map((manifest) => manifest.id);
    assert.equal(new Set(ids).size, ids.length);
    const tiers = BUNDLED_MANIFESTS.map((manifest) => manifest.tier);
    assert.deepEqual(
      tiers,
      tiers.toSorted((a, b) => Number(a !== "core") - Number(b !== "core")),
    );
    assert.deepEqual(
      BUNDLED_MANIFESTS.filter((manifest) => manifest.tier === "core").map(({ id }) => id),
      [
        "core-fields",
        "core-views",
        "core-record",
        "core-home",
        "core-nav",
        "managed-source",
        "postgres-source",
        "crm-starter",
      ],
    );
  });

  test("the table is the one plugin whose app half is in apps/web", () => {
    assert.deepEqual([...IN_APP_PLUGIN_IDS], ["core-views"]);
  });

  test("panel options parse {}, and every options schema converts to JSON Schema", () => {
    for (const manifest of MANIFESTS) {
      for (const panel of manifest.contributes.panels ?? []) {
        assert.ok(panel.options?.safeParse({}).success ?? true, `${manifest.id}/${panel.id}`);
      }
      for (const viewType of manifest.contributes.viewTypes ?? []) {
        assert.doesNotThrow(() => z.toJSONSchema(viewType.options, { io: "input" }));
      }
    }
  });

  test("full ids are API: each one is pinned, so a removed or renamed id fails here", () => {
    assert.deepEqual(fullIds("fieldTypes"), [
      "text",
      "long_text",
      "number",
      "currency",
      "rating",
      "checkbox",
      "date",
      "timestamp",
      "select",
      "multi_select",
      "email",
      "phone",
      "url",
      "record_reference",
      "json",
      "ai-enrich/ai",
    ]);
    assert.deepEqual(fullIds("viewTypes"), ["table", "kanban/board"]);
    assert.deepEqual(fullIds("dataSourceKinds"), ["managed", "postgres"]);
    assert.deepEqual(fullIds("panels"), [
      "core-record/fields",
      "core-record/related",
      "core-record/activity",
      "core-home/objects",
      "core-home/get-started",
      "core-home/activity",
      "core-nav/home",
      "core-nav/objects",
      "core-nav/settings",
      "copilot/dock",
      "ai-enrich/evidence",
    ]);
    assert.deepEqual(fullIds("templates"), ["crm-starter/sales"]);
  });

  test("a plugin that owns a bare type id is core", () => {
    for (const manifest of MANIFESTS) {
      for (const kind of TYPE_KINDS) {
        for (const declared of manifest.contributes[kind] ?? []) {
          const id = contributionId(manifest, kind, declared.id);
          assert.ok(id.includes("/") || manifest.tier === "core", `${manifest.id}: ${id}`);
        }
      }
    }
  });
});
