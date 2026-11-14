import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { renderHomeMarkdown, renderNotFoundMarkdown, renderPageMarkdown } from "./markdown";
import { PROSE_PAGE_PATHS } from "./prose-paths";

const ORIGIN = "http://127.0.0.1:3000";

const prosePages = PROSE_PAGE_PATHS.map((url) => ({ title: url.slice(1), url }));

describe("renderHomeMarkdown", () => {
  const body = renderHomeMarkdown([{ title: "API", url: "/docs/api" }], prosePages, ORIGIN);

  test("leads with the product name and a when-to-use section", () => {
    assert.match(body, /^# Dataembed — /u);
    assert.match(body, /\n## When to use this\n/u);
  });

  test("links every prose page and doc on the serving deployment", () => {
    for (const path of PROSE_PAGE_PATHS) {
      assert.ok(body.includes(`(${ORIGIN}${path})`), path);
    }
    assert.ok(body.includes(`(${ORIGIN}/docs/api)`));
  });

  test("points agents at this deployment's MCP server", () => {
    assert.ok(body.includes(`${ORIGIN}/api/mcp`));
    assert.doesNotMatch(body, /www\.dataembed\.com/u);
  });
});

describe("renderPageMarkdown", () => {
  test("wraps a page body with its heading and description", () => {
    const body = renderPageMarkdown({ description: "d", heading: "T" }, "\nbody\n", ORIGIN);
    assert.match(body, /^# T\n\n> d\n\nbody\n\n---\n\n\[Dataembed\]/u);
  });

  test("puts a dateline between the description and the body", () => {
    const body = renderPageMarkdown(
      { dateline: "**Effective as of** November 8, 2026", description: "d", heading: "T" },
      "body",
      ORIGIN,
    );
    assert.match(body, /^# T\n\n> d\n\n\*\*Effective as of\*\* November 8, 2026\n\nbody\n/u);
  });
});

describe("renderNotFoundMarkdown", () => {
  test("names the path and points at recovery surfaces", () => {
    const body = renderNotFoundMarkdown("/nope", ORIGIN);
    assert.ok(body.includes(`\`/nope\` does not exist on ${ORIGIN}.`));
    for (const path of ["/sitemap.xml", "/llms.txt", "/docs"]) {
      assert.ok(body.includes(`(${ORIGIN}${path})`), path);
    }
  });
});
