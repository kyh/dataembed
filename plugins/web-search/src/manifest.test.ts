import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { z } from "zod";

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

  it("declares whole-number limits with bounds, so the runtime refuses 2.5 queries", () => {
    const limit = z.object({ maximum: z.number(), minimum: z.number(), type: z.string() });
    const { properties } = z
      .object({ properties: z.object({ maxQueries: limit, maxResults: limit }) })
      .parse(z.toJSONSchema(manifest.settings, { io: "input" }));
    assert.deepEqual(properties, {
      maxQueries: { maximum: 8, minimum: 1, type: "integer" },
      maxResults: { maximum: 100, minimum: 1, type: "integer" },
    });
    assert.equal(manifest.settings.shape.maxQueries.safeParse(2.5).success, false);
    assert.deepEqual(manifest.settings.parse({}), { maxQueries: 4, maxResults: 25 });
  });
});
