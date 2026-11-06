/**
 * The data-source kinds are declared in the contract (`DATA_SOURCE_KINDS`, which the service's
 * kind map is keyed by) and contributed by plugins: this ties the two together. Each kind is
 * contributed exactly once, by a core plugin (a kind is vocabulary stored in `data_source.kind`, so
 * no workspace may turn it off), as the contract's own declaration; each kind people connect has
 * the UI they connect it with.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  DATA_SOURCE_KIND_IDS,
  DATA_SOURCE_KINDS,
  isConnectableKind,
} from "@repo/contract/data-source/kinds";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { BUNDLED_APPS } from "./app";
import { BUNDLED_MANIFESTS } from "./manifests";

const MANIFESTS: readonly PluginManifest[] = BUNDLED_MANIFESTS;
const apps = new Map(Object.entries(BUNDLED_APPS));

/** The plugins that contribute `kind`, with the declaration each contributes. */
const contributorsOf = (kind: string) =>
  MANIFESTS.flatMap((manifest) =>
    (manifest.contributes.dataSourceKinds ?? [])
      .filter((declaration) => declaration.id === kind)
      .map((declaration) => ({ declaration, manifest })),
  );

describe("data-source kinds", () => {
  test("each kind is contributed exactly once, by a core plugin, as the contract declares it", () => {
    for (const kind of DATA_SOURCE_KIND_IDS) {
      const contributors = contributorsOf(kind);
      assert.equal(contributors.length, 1, `${kind} is contributed once`);
      const [contributor] = contributors;
      assert.ok(contributor);
      assert.equal(
        contributor.manifest.tier,
        "core",
        `${contributor.manifest.id} contributes ${kind}`,
      );
      assert.equal(
        contributor.declaration,
        DATA_SOURCE_KINDS[kind],
        `${kind} is the contract's declaration`,
      );
    }
  });

  test("no plugin contributes a kind the contract doesn't declare", () => {
    const declared = new Set<string>(DATA_SOURCE_KIND_IDS);
    const contributed = MANIFESTS.flatMap((manifest) =>
      (manifest.contributes.dataSourceKinds ?? []).map((declaration) => declaration.id),
    );
    assert.deepEqual(
      contributed.filter((id) => !declared.has(id)),
      [],
    );
  });

  test("every kind people connect has its app binding, from the plugin that contributes it", () => {
    for (const kind of DATA_SOURCE_KIND_IDS.filter(isConnectableKind)) {
      const [contributor] = contributorsOf(kind);
      assert.ok(contributor, kind);
      const binding = apps.get(contributor.manifest.id)?.bindings.dataSourceKinds?.[kind];
      assert.ok(binding, `${contributor.manifest.id} binds ${kind}`);
      assert.ok(binding.ConnectionForm);
      assert.ok(binding.ConnectionDetails);
      assert.ok(binding.summarize);
    }
  });
});
