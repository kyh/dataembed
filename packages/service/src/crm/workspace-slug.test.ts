import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";

import { FALLBACK_WORKSPACE_SLUG, randomSlugSuffix, workspaceSlug } from "./workspace-slug";

/** The slug before its suffix. */
const baseOf = (name: string) => workspaceSlug(name, "abc123").slice(0, -"-abc123".length);

describe("workspaceSlug", () => {
  test("is the name's slug, then the suffix", () => {
    assert.equal(workspaceSlug("Acme Test", "abc123"), "acme-test-abc123");
    assert.equal(workspaceSlug("  Sales & Ops!! ", "k3x9q0"), "sales-ops-k3x9q0");
    assert.equal(workspaceSlug("Café Ünited", "000000"), "cafe-uenited-000000");
  });

  test("lowercases the name and hyphenates every run of other characters", () => {
    assert.equal(baseOf("Hello World"), "hello-world");
    assert.equal(baseOf("hello\tworld\nagain"), "hello-world-again");
    assert.equal(baseOf("  My Cool -- Project!  "), "my-cool-project");
    assert.equal(baseOf("hello@world!"), "hello-world");
    assert.equal(baseOf("Project 123"), "project-123");
  });

  test("spells other scripts in Latin letters, and no hyphen at either end", () => {
    assert.equal(baseOf("café latte"), "cafe-latte");
    assert.equal(baseOf("José Müller"), "jose-mueller");
    assert.equal(baseOf("Иван"), "ivan");
    assert.equal(baseOf("-hello-"), "hello");
    assert.equal(baseOf("!hello!"), "hello");
  });

  test("falls back for a name with nothing to spell in Latin letters", () => {
    for (const name of ["李明", "", "!!!"]) {
      assert.equal(workspaceSlug(name, "abcdef"), `${FALLBACK_WORKSPACE_SLUG}-abcdef`, name);
    }
  });

  test("bounds a long name without leaving a dangling hyphen", () => {
    const slug = workspaceSlug(`${"a".repeat(39)} b${"c".repeat(30)}`, "abcdef");
    assert.equal(slug, `${"a".repeat(39)}-abcdef`);
  });

  test("always has a workspace slug's shape, which the app's routes rely on", () => {
    const names = [
      "Acme",
      "李明",
      "",
      "!!!",
      "api",
      "settings",
      "docs",
      ".well-known",
      "-a-",
      "a--b",
      `${"x".repeat(39)}-y`,
      "Café Ünited",
      "123",
    ];
    for (const name of names) {
      for (let round = 0; round < 20; round += 1) {
        const slug = workspaceSlug(name, randomSlugSuffix());
        assert.ok(isWorkspaceSlug(slug), `${JSON.stringify(name)} → ${slug}`);
      }
    }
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
