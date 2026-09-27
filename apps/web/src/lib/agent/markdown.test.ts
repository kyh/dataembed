import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "./markdown";
import { findProsePage, privacyPage, prosePages } from "./site-pages";

describe("renderHomeMarkdown", () => {
  const body = renderHomeMarkdown([{ title: "API", url: "/docs/api" }]);

  test("leads with the product name and a when-to-use section", () => {
    assert.match(body, /^# Dataembed — /u);
    assert.match(body, /\n## When to use this\n/u);
  });

  test("links every prose page and doc", () => {
    for (const page of prosePages) {
      assert.ok(body.includes(`(https://www.dataembed.com${page.path})`), page.path);
    }
    assert.ok(body.includes("(https://www.dataembed.com/docs/api)"));
  });
});

describe("renderProsePageMarkdown", () => {
  test("renders the heading, summary, date and every section", () => {
    const body = renderProsePageMarkdown(privacyPage);
    assert.match(body, /^# Privacy Policy\n\n> /u);
    assert.match(body, /Last updated /u);
    for (const block of privacyPage.blocks) {
      if (block.kind === "heading") {
        assert.ok(body.includes(`## ${block.text}`), block.text);
      }
    }
  });

  test("trust pages carry enough real text to stand alone", () => {
    for (const path of ["/about", "/contact", "/privacy"]) {
      const page = findProsePage(path);
      assert.ok(page, path);
      assert.ok(renderProsePageMarkdown(page).length >= 500, path);
    }
  });
});

describe("renderDocMarkdown", () => {
  test("wraps a doc body with its title and description", () => {
    const body = renderDocMarkdown({ description: "d", title: "T", url: "/docs/t" }, "\nbody\n");
    assert.match(body, /^# T\n\n> d\n\nbody\n/u);
  });
});

describe("renderNotFoundMarkdown", () => {
  test("names the path and points at recovery surfaces", () => {
    const body = renderNotFoundMarkdown("/nope");
    assert.match(body, /`\/nope` does not exist/u);
    for (const path of ["/sitemap.xml", "/llms.txt", "/docs"]) {
      assert.ok(body.includes(`(https://www.dataembed.com${path})`), path);
    }
  });
});
