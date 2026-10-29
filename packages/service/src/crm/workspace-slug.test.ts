import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";

import {
  FALLBACK_WORKSPACE_SLUG,
  randomSlugSuffix,
  slugify,
  workspaceSlug,
} from "./workspace-slug";

describe("slugify", () => {
  test("lowercases and hyphenates every run of other characters", () => {
    assert.equal(slugify("Hello World"), "hello-world");
    assert.equal(slugify("hello\tworld\nagain"), "hello-world-again");
    assert.equal(slugify("  My Cool -- Project!  "), "my-cool-project");
    assert.equal(slugify("hello@world!"), "hello-world");
    assert.equal(slugify("Project 123"), "project-123");
  });

  test("keeps the base letter of accented characters", () => {
    assert.equal(slugify("café latte"), "cafe-latte");
    assert.equal(slugify("José Müller"), "jose-muller");
  });

  test("leaves nothing for scripts with no ASCII base, and no hyphen at either end", () => {
    assert.equal(slugify("李明"), "");
    assert.equal(slugify("Иван"), "");
    assert.equal(slugify(""), "");
    assert.equal(slugify("-hello-"), "hello");
    assert.equal(slugify("!hello!"), "hello");
  });
});

describe("workspaceSlug", () => {
  test("is the name's slug, then the suffix", () => {
    assert.equal(workspaceSlug("Acme Test", "abc123"), "acme-test-abc123");
    assert.equal(workspaceSlug("  Sales & Ops!! ", "k3x9q0"), "sales-ops-k3x9q0");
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
