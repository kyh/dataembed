import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { register } from "fumadocs-mdx/node";

register();

const route = await import("./route.ts");

const markdownOf = async (slug: string[]) =>
  await route.GET(new Request("http://localhost:3000/"), { params: Promise.resolve({ slug }) });

describe("Markdown route", () => {
  for (const [name, slug, status] of [
    ["the home page", [], 200],
    ["a site page", ["about"], 200],
    ["a docs page", ["docs", "api"], 200],
    ["a path with no page", ["nope"], 404],
  ] as const) {
    test(`answers ${name} as a Markdown variant of its URL, kept out of search`, async () => {
      const response = await markdownOf([...slug]);
      const body = await response.text();

      assert.equal(response.status, status);
      assert.equal(response.headers.get("content-type"), "text/markdown; charset=utf-8");
      assert.equal(response.headers.get("vary"), "Accept");
      assert.equal(response.headers.get("x-robots-tag"), "noindex");
      assert.equal(response.headers.get("x-markdown-tokens"), String(Math.ceil(body.length / 4)));
    });
  }
});
