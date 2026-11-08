import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { AGENT_UNAVAILABLE_MESSAGE } from "../agent/availability";
import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import {
  collectPluginInstructions,
  listPluginActions,
  listPlugins,
  updatePluginSettings,
} from "./runtime";

/**
 * The first-party plugins through the real runtime in a workspace of a deployment without its
 * Anthropic agent (the test environment has none): the AI plugins report what they need.
 */
describe("first-party plugins without the deployment's agent", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("each plugin, in bundled order, is on and says what it needs", async () => {
    const plugins = await listPlugins(fixture.workspace);
    assert.deepEqual(
      plugins.map((plugin) => [plugin.id, plugin.tier, plugin.state, plugin.stateMessage]),
      [
        ["core-fields", "core", "enabled", null],
        ["core-views", "core", "enabled", null],
        ["core-record", "core", "enabled", null],
        ["core-home", "core", "enabled", null],
        ["core-nav", "core", "enabled", null],
        ["managed-source", "core", "enabled", null],
        ["postgres-source", "core", "enabled", null],
        ["crm-starter", "core", "enabled", null],
        ["kanban", "default", "enabled", null],
        ["copilot", "default", "needs_configuration", AGENT_UNAVAILABLE_MESSAGE],
        ["ai-enrich", "default", "needs_configuration", AGENT_UNAVAILABLE_MESSAGE],
        ["web-search", "default", "needs_configuration", AGENT_UNAVAILABLE_MESSAGE],
        ["copilot-instructions", "default", "enabled", null],
      ],
    );
    assert.ok(plugins.every((plugin) => plugin.followsDefault));
    assert.deepEqual(await listPluginActions(fixture.workspace, { object: "companies" }), []);
  });

  test("contributes copilot instructions from enabled plugins", async () => {
    await updatePluginSettings(fixture.workspace, {
      pluginId: "copilot-instructions",
      settings: { instructions: "Always answer in British English." },
    });
    assert.equal(
      await collectPluginInstructions(fixture.workspace),
      "## Copilot instructions\n\nAlways answer in British English.",
    );
  });
});
