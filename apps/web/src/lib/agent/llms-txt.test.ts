import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { renderLlmsTxt } from "./llms-txt";

const docs = [
  { description: "The JSON API.", title: "API", url: "/docs/api" },
  { title: "How it works", url: "/docs/how-it-works" },
];

describe("renderLlmsTxt", () => {
  const body = renderLlmsTxt(docs);
  const lines = body.split("\n");

  test("follows the llmstxt.org shape: H1, then a blockquote summary", () => {
    assert.equal(lines[0], "# Dataembed");
    assert.equal(lines[1], "");
    assert.match(lines[2] ?? "", /^> Dataembed turns a plain-English description/u);
  });

  test("puts the when-to-use guidance before the first H2 link list", () => {
    const whenToUse = body.indexOf("**When to use Dataembed:**");
    const firstH2 = body.indexOf("\n## ");
    assert.ok(whenToUse > 0 && whenToUse < firstH2);
    assert.match(body, /Not a fit/u);
  });

  test("links the OpenAPI spec, the docs and the trust pages as absolute URLs", () => {
    assert.match(body, /\[\/openapi\.json\]\(https:\/\/www\.dataembed\.com\/openapi\.json\)/u);
    assert.match(body, /- \[API\]\(https:\/\/www\.dataembed\.com\/docs\/api\): The JSON API\./u);
    assert.match(
      body,
      /- \[How it works\]\(https:\/\/www\.dataembed\.com\/docs\/how-it-works\)$/mu,
    );
    for (const path of ["/about", "/contact", "/privacy", "/terms"]) {
      assert.ok(body.includes(`(https://www.dataembed.com${path})`), path);
    }
    assert.match(body, /- \[Privacy Policy\]\(https:\/\/www\.dataembed\.com\/privacy\): /u);
    assert.match(body, /- \[Terms of Use\]\(https:\/\/www\.dataembed\.com\/terms\): /u);
  });

  test("makes no source-availability claims, since the repository is private", () => {
    assert.doesNotMatch(body, /github\.com\/kyh\/dataembed|open[ -]source|self-host|\bMIT\b/iu);
  });

  test("ends with exactly one newline", () => {
    assert.ok(body.endsWith("\n") && !body.endsWith("\n\n"));
  });
});
