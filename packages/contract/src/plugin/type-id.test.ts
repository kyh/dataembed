import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  contributionId,
  localIdSchema,
  parseContributionId,
  pluginIdSchema,
  qualifiedIdSchema,
  typeIdSchema,
} from "./type-id";

describe("contribution ids", () => {
  test("bare and qualified ids parse", () => {
    assert.deepEqual(parseContributionId("text"), { localId: "text", pluginId: null });
    assert.deepEqual(parseContributionId("ai-enrich/ai"), { localId: "ai", pluginId: "ai-enrich" });
    assert.equal(typeIdSchema.safeParse("long_text").success, true);
    assert.equal(typeIdSchema.safeParse("kanban/board").success, true);
  });

  test("contributionId follows tier × kind: core types are bare, everything else qualified", () => {
    const core = { id: "core-record", tier: "core" as const };
    const fields = { id: "core-fields", tier: "core" as const };
    const plugin = { id: "kanban", tier: "default" as const };
    assert.equal(contributionId(core, "panels", "fields"), "core-record/fields");
    assert.equal(contributionId(fields, "fieldTypes", "text"), "text");
    assert.equal(contributionId(core, "templates", "sales"), "core-record/sales");
    assert.equal(contributionId(plugin, "viewTypes", "board"), "kanban/board");
    assert.equal(contributionId(plugin, "panels", "dock"), "kanban/dock");
  });

  test("the schemas refuse malformed ids", () => {
    for (const id of ["/ai", "ai-enrich/", "Ai/x"]) {
      assert.equal(qualifiedIdSchema.safeParse(id).success, false, id);
      assert.equal(typeIdSchema.safeParse(id).success, false, id);
    }
    assert.equal(localIdSchema.safeParse("Board").success, false);
    assert.equal(pluginIdSchema.safeParse("web_search").success, false);
    assert.equal(pluginIdSchema.safeParse("web-search").success, true);
  });
});
