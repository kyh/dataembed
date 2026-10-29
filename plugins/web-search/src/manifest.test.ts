import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { manifest } from "./manifest";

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
});
