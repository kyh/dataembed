import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { renderLlmsTxt } from "./llms-txt";

const docs = [
  { description: "The JSON API.", title: "API", url: "/docs/api" },
  { title: "How it works", url: "/docs/how-it-works" },
];

const pages = [
  { description: "About it.", title: "About", url: "/about" },
  { description: "Reach us.", title: "Contact", url: "/contact" },
  { description: "Your data.", title: "Privacy Policy", url: "/privacy" },
  { description: "The terms.", title: "Terms of Use", url: "/terms" },
];

const ORIGIN = "https://crm.example.com";

describe("renderLlmsTxt", () => {
  const body = renderLlmsTxt({ docs, pages }, ORIGIN);
  const lines = body.split("\n");

  test("follows the llmstxt.org shape: H1, then a blockquote summary", () => {
    assert.equal(lines[0], "# Dataembed");
    assert.equal(lines[1], "");
    assert.match(lines[2] ?? "", /^> Dataembed is an AI-native CRM/u);
  });

  test("puts the when-to-use guidance before the first H2 link list", () => {
    const whenToUse = body.indexOf("**When to use Dataembed:**");
    const firstH2 = body.indexOf("\n## ");
    assert.ok(whenToUse > 0 && whenToUse < firstH2);
    assert.match(body, /Not a fit/u);
  });

  test("links the OpenAPI spec, the docs and the trust pages on the serving deployment", () => {
    assert.ok(body.includes(`[/openapi.json](${ORIGIN}/openapi.json)`));
    assert.ok(body.includes(`- [API](${ORIGIN}/docs/api): The JSON API.`));
    assert.match(body, /- \[How it works\]\(https:\/\/crm\.example\.com\/docs\/how-it-works\)$/mu);

    for (const path of ["/about", "/contact", "/privacy", "/terms"]) {
      assert.ok(body.includes(`(${ORIGIN}${path})`), path);
    }

    assert.ok(body.includes(`- [Privacy Policy](${ORIGIN}/privacy): `));
    assert.ok(body.includes(`- [Terms of Use](${ORIGIN}/terms): `));
  });

  test("sends agents to this deployment's MCP server and API, never another host", () => {
    assert.ok(body.includes(`point an MCP client at ${ORIGIN}/api/mcp`));
    assert.ok(body.includes(`the JSON API at ${ORIGIN}/api/v1`));
    assert.doesNotMatch(body, /dataembed\.com/u);
  });

  test("lists only links under ## API, per the llmstxt.org file-list format", () => {
    const api = body.slice(body.indexOf("\n## API\n") + 1, body.indexOf("\n## Optional\n"));
    const items = api.split("\n").filter((line) => line !== "" && !line.startsWith("## "));
    assert.ok(items.length > 0);

    for (const item of items) {
      assert.match(item, /^- \[/u);
    }
  });

  test("ends with the trust pages under ## Optional, which an agent short of context may skip", () => {
    const optional = body.indexOf("\n## Optional\n");
    assert.equal(body.lastIndexOf("\n## "), optional);

    for (const path of ["/about", "/contact", "/privacy", "/terms"]) {
      assert.ok(body.includes(`](${ORIGIN}${path})`, optional), path);
    }
  });

  test("offers Markdown only for the pages that answer with it", () => {
    assert.doesNotMatch(body, /any page URL/u);
    assert.match(body, /app pages are HTML only/u);
  });

  test("makes no source-availability claims, since the repository is private", () => {
    assert.doesNotMatch(body, /github\.com\/kyh\/dataembed|open[ -]source|self-host|\bMIT\b/iu);
  });

  test("ends with exactly one newline", () => {
    assert.ok(body.endsWith("\n") && !body.endsWith("\n\n"));
  });
});
