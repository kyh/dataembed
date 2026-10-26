import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { FALLBACK_WORKSPACE_SLUG, randomSlugSuffix, workspaceSlug } from "./workspace-slug";

describe("workspaceSlug", () => {
  test("lowercases the name, hyphenates it and appends the suffix", () => {
    assert.equal(workspaceSlug("Acme Test", "abc123"), "acme-test-abc123");
    assert.equal(workspaceSlug("  Sales & Ops!! ", "k3x9q0"), "sales-ops-k3x9q0");
  });

  test("keeps the base letter of accented characters", () => {
    assert.equal(workspaceSlug("Café Ünited", "000000"), "cafe-united-000000");
  });

  test("falls back for a name with no ASCII letters or digits", () => {
    assert.equal(workspaceSlug("李明", "abcdef"), `${FALLBACK_WORKSPACE_SLUG}-abcdef`);
    assert.equal(workspaceSlug("!!!", "abcdef"), `${FALLBACK_WORKSPACE_SLUG}-abcdef`);
  });

  test("bounds a long name without leaving a dangling hyphen", () => {
    const slug = workspaceSlug(`${"a".repeat(39)} b${"c".repeat(30)}`, "abcdef");
    assert.equal(slug, `${"a".repeat(39)}-abcdef`);
  });
});

describe("randomSlugSuffix", () => {
  test("is six base-36 characters, different each time", () => {
    const suffixes = new Set(Array.from({ length: 20 }, () => randomSlugSuffix()));
    for (const suffix of suffixes) {
      assert.match(suffix, /^[0-9a-z]{6}$/u);
    }
    assert.ok(suffixes.size > 1);
  });
});
