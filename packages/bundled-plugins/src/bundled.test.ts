import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { contributionId } from "@repo/contract/plugin/type-id";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { BUNDLED_MANIFESTS } from "./manifests";

const MANIFESTS: readonly PluginManifest[] = BUNDLED_MANIFESTS;

const fullIds = (kind: "dataSourceTypes" | "panels" | "samples" | "themes" | "viewTypes") =>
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
        "core-views",
        "core-record",
        "core-home",
        "core-nav",
        "themes",
        "postgres-source",
        "sales-sample",
      ],
    );
  });

  test("full ids are API: each one is pinned, so a removed or renamed id fails here", () => {
    assert.deepEqual(fullIds("viewTypes"), ["table", "chart", "documents", "kanban/board"]);
    assert.deepEqual(fullIds("dataSourceTypes"), ["postgres"]);
    assert.deepEqual(fullIds("panels"), [
      "core-record/fields",
      "core-record/related",
      "core-record/activity",
      "core-home/objects",
      "core-home/get-started",
      "core-home/activity",
      "core-nav/home",
      "core-nav/objects",
      "core-nav/query",
      "core-nav/settings",
      "copilot/dock",
    ]);
    assert.deepEqual(fullIds("samples"), ["sales-sample/sales"]);
    assert.deepEqual(fullIds("themes"), ["themes/fieldnote", "themes/youspot"]);
  });
});
