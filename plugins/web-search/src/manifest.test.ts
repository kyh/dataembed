import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { z } from "zod";

import { manifest } from "./manifest";

describe("manifest", () => {
  it("runs on the agent, so it waits for AI", () => {
    assert.equal(manifest.id, "web-search");
    assert.equal(manifest.category, "data");
    assert.equal(manifest.requiresAi, true);
  });

  it("declares a whole-number limit with bounds, so the runtime refuses 2.5 results", () => {
    const limit = z.object({ maximum: z.number(), minimum: z.number(), type: z.string() });
    const { properties } = z
      .object({ properties: z.object({ maxResults: limit }) })
      .parse(z.toJSONSchema(manifest.settings, { io: "input" }));
    assert.deepEqual(properties, { maxResults: { maximum: 100, minimum: 1, type: "integer" } });
    assert.equal(manifest.settings.shape.maxResults.safeParse(2.5).success, false);
    assert.deepEqual(manifest.settings.parse({}), { maxResults: 25 });
  });
});
