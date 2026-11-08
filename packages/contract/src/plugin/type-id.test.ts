import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  contributionId,
  localIdSchema,
  parseContributionId,
  pluginIdSchema,
  qualifiedIdSchema,
  typeIdSchema,
  workspacePluginIdSchema,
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
    assert.equal(contributionId(core, "samples", "sales"), "core-record/sales");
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

  test("a workspace plugin's id starts with ws-, which no bundled plugin's may", () => {
    assert.equal(workspacePluginIdSchema.safeParse("ws-pipeline").success, true);
    assert.equal(workspacePluginIdSchema.safeParse(`ws-${"a".repeat(57)}`).success, true);
    assert.equal(workspacePluginIdSchema.safeParse(`ws-${"a".repeat(58)}`).success, false);
    for (const id of ["pipeline", "ws-", "ws-Pipeline", "ws-1st", "ws_pipeline"]) {
      assert.equal(workspacePluginIdSchema.safeParse(id).success, false, id);
    }
    assert.equal(pluginIdSchema.safeParse("ws-pipeline").success, false);
    assert.equal(pluginIdSchema.safeParse("wsx").success, true);
    assert.deepEqual(parseContributionId("ws-pipeline/chart"), {
      localId: "chart",
      pluginId: "ws-pipeline",
    });
    assert.equal(qualifiedIdSchema.safeParse("ws-pipeline/chart").success, true);
  });
});
