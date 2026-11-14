import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { frontmatter } from "fumadocs-core/content/md/frontmatter";
import { getTableOfContents } from "fumadocs-core/content/toc";

import { hasMarkdownVersion, PROSE_PAGE_PATHS } from "./prose-paths";

const CONTENT_DIR = path.join(import.meta.dirname, "../../../content/pages");

const prosePaths: ReadonlySet<string> = new Set(PROSE_PAGE_PATHS);

/** A page's Markdown as authored, without its frontmatter. */
const bodyOf = (pagePath: string): string =>
  frontmatter(readFileSync(path.join(CONTENT_DIR, `${pagePath.slice(1)}.mdx`), "utf-8")).content;

/** The `#anchor` of every heading, slugged as the MDX build slugs them. */
const anchorsOf = (pagePath: string): Set<string> =>
  new Set(getTableOfContents(bodyOf(pagePath)).map((item) => item.url));

const IN_PAGE_LINK = /\]\((?<target>\/[^)#\s]*)?#(?<anchor>[^)\s]+)\)/gu;

describe("prose paths", () => {
  test("name one page per file in content/pages, and only those", () => {
    const files = readdirSync(CONTENT_DIR).map((file) => `/${path.parse(file).name}`);
    assert.deepEqual(files.toSorted(), [...PROSE_PAGE_PATHS].toSorted());
  });

  test("have a Markdown version, as the home page and the docs do", () => {
    for (const pagePath of ["/", ...PROSE_PAGE_PATHS, "/docs", "/docs/api"]) {
      assert.equal(hasMarkdownVersion(pagePath), true, pagePath);
    }
  });

  test("leave the app and sign-in pages to HTML", () => {
    for (const pagePath of [
      "/auth/login",
      "/workspaces",
      "/acme-k3x9q0",
      "/acme-k3x9q0/objects/companies",
      "/acme-k3x9q0/settings/ai",
      "/docsx",
    ]) {
      assert.equal(hasMarkdownVersion(pagePath), false, pagePath);
    }
  });
});

describe("prose pages", () => {
  test("carry enough real text to stand alone", () => {
    for (const pagePath of PROSE_PAGE_PATHS) {
      assert.ok(bodyOf(pagePath).length >= 500, pagePath);
    }
  });

  test("send every anchored link to a heading that exists", () => {
    for (const pagePath of PROSE_PAGE_PATHS) {
      for (const link of bodyOf(pagePath).matchAll(IN_PAGE_LINK)) {
        const target = link.groups?.target ?? pagePath;
        // A docs page carries its own anchors; only prose pages are checked here.
        if (prosePaths.has(target)) {
          assert.ok(anchorsOf(target).has(`#${link.groups?.anchor}`), `${pagePath}: ${link[0]}`);
        }
      }
    }
  });

  test("leave no template placeholder or drafting note behind", () => {
    for (const pagePath of ["/privacy", "/terms"]) {
      assert.doesNotMatch(bodyOf(pagePath), /<mark>|INSERT|\[[A-Z][A-Z ]+\]|\bCompany\b/u);
    }
  });
});
