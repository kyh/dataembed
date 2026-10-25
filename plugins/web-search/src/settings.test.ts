import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { manifest } from "./manifest";
import { parseSettings } from "./settings";
import { webSearchAction } from "./web-search-action";

describe("parseSettings", () => {
  it("applies the manifest defaults", () => {
    assert.deepEqual(parseSettings({}), { maxQueries: 4, maxResults: 25 });
  });

  it("reads stored values", () => {
    assert.deepEqual(parseSettings({ maxQueries: 2, maxResults: 60 }), {
      maxQueries: 2,
      maxResults: 60,
    });
  });

  it("clamps and rounds out-of-range numbers", () => {
    assert.deepEqual(parseSettings({ maxQueries: 0, maxResults: 500.4 }), {
      maxQueries: 1,
      maxResults: 100,
    });
    assert.deepEqual(parseSettings({ maxQueries: 2.6, maxResults: 10 }), {
      maxQueries: 3,
      maxResults: 10,
    });
  });

  it("falls back to defaults on malformed values", () => {
    assert.deepEqual(parseSettings({ maxQueries: "lots", maxResults: null }), {
      maxQueries: 4,
      maxResults: 25,
    });
  });
});

describe("manifest", () => {
  it("declares the provider secrets with env fallbacks", () => {
    assert.equal(manifest.id, "web-search");
    assert.equal(manifest.category, "data");
    assert.deepEqual(
      Object.entries(manifest.secrets).map(([key, secret]) => [key, secret.env]),
      [
        ["exaApiKey", "EXA_API_KEY"],
        ["firecrawlApiKey", "FIRECRAWL_API_KEY"],
        ["parallelApiKey", "PARALLEL_API_KEY"],
      ],
    );
  });

  it("declares whole-number limits, so the runtime refuses 2.5 queries", () => {
    assert.equal(manifest.settings.maxQueries.integer, true);
    assert.equal(manifest.settings.maxResults.integer, true);
  });

  it("marks the web search action read-only: it writes nothing", () => {
    assert.equal(webSearchAction.readOnly, true);
  });
});
