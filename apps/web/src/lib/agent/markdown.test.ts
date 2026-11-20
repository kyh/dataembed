import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "./markdown";

const ORIGIN = "http://127.0.0.1:3000";

describe("renderHomeMarkdown", () => {
  const body = renderHomeMarkdown(
    { docs: [{ title: "API", url: "/docs/api" }], pages: [{ title: "About", url: "/about" }] },
    ORIGIN,
  );

  test("leads with the product name and a when-to-use section", () => {
    assert.match(body, /^# Dataembed — /u);
    assert.match(body, /\n## When to use this\n/u);
  });

  test("links every page it is given on the serving deployment", () => {
    assert.ok(body.includes(`- [API](${ORIGIN}/docs/api)\n- [About](${ORIGIN}/about)`));
  });

  test("points agents at this deployment's MCP server", () => {
    assert.ok(body.includes(`${ORIGIN}/api/mcp`));
    assert.doesNotMatch(body, /www\.dataembed\.com/u);
  });

  test("offers Markdown only for the pages that answer with it", () => {
    assert.doesNotMatch(body, /any page URL/u);
    assert.match(body, /app pages are HTML only/u);
  });
});

describe("renderProsePageMarkdown", () => {
  test("heads the body with the page, its summary and its date", () => {
    const page = { description: "d", heading: "H" };
    assert.match(renderProsePageMarkdown(page, "body", ORIGIN), /^# H\n\n> d\n\nbody\n/u);
    assert.match(
      renderProsePageMarkdown({ ...page, dateline: { text: "Since today." } }, "body", ORIGIN),
      /^# H\n\n> d\n\nSince today\.\n\nbody\n/u,
    );
    assert.match(
      renderProsePageMarkdown(
        { ...page, dateline: { label: "Revised:", text: "today" } },
        "body",
        ORIGIN,
      ),
      /^# H\n\n> d\n\n\*\*Revised:\*\* today\n\nbody\n/u,
    );
  });

  test("keeps strong text and anchors, and makes on-site links absolute", () => {
    const body = renderProsePageMarkdown(
      { description: "d", heading: "H" },
      "See **this**, [the terms](/terms), [below](#index) and [mail](mailto:a@b.co).",
      ORIGIN,
    );

    assert.ok(
      body.includes(
        `See **this**, [the terms](${ORIGIN}/terms), [below](#index) and [mail](mailto:a@b.co).`,
      ),
    );
  });
});

describe("renderDocMarkdown", () => {
  test("wraps a doc body with its title and description", () => {
    const body = renderDocMarkdown({ description: "d", title: "T" }, "\nbody\n", ORIGIN);
    assert.match(body, /^# T\n\n> d\n\nbody\n/u);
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
