import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { AGENT_UNAVAILABLE_MESSAGE } from "../agent/availability";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace.fixture";
import {
  collectPluginInstructions,
  listPluginActions,
  listPlugins,
  runPluginAction,
  updatePluginSettings,
} from "./plugins";

describe("first-party plugins without the deployment's agent", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.workspaceId);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("each plugin, in bundled order, is on and says what it needs", async () => {
    const ON = { byDefault: true, state: "enabled" };

    const UNREADY = {
      byDefault: true,
      reason: AGENT_UNAVAILABLE_MESSAGE,
      state: "needs_configuration",
    };

    const plugins = await listPlugins(fixture.workspace);
    assert.deepEqual(
      plugins.map((plugin) => [plugin.id, plugin.tier, plugin.status]),
      [
        ["core-views", "core", ON],
        ["core-record", "core", ON],
        ["core-home", "core", ON],
        ["core-nav", "core", ON],
        ["themes", "core", ON],
        ["postgres-source", "core", ON],
        ["sales-sample", "core", ON],
        ["kanban", "default", ON],
        ["copilot", "default", UNREADY],
        ["ai-fill", "default", UNREADY],
        ["web-search", "default", UNREADY],
        ["copilot-instructions", "default", ON],
      ],
    );
    assert.deepEqual(await listPluginActions(fixture.workspace, { object: "companies" }), []);
    await assert.rejects(
      runPluginAction(
        fixture.workspace,
        {
          actionId: "find-records",
          input: {},
          pluginId: "web-search",
          target: { object: "companies" },
        },
        { startJob: async () => await Promise.reject(new Error("unused")) },
      ),
      hasCode("PRECONDITION_FAILED", AGENT_UNAVAILABLE_MESSAGE),
    );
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
    await updatePluginSettings(fixture.workspace, {
      pluginId: "copilot-instructions",
      settings: { instructions: "  \n" },
    });
    assert.equal(await collectPluginInstructions(fixture.workspace), "", "blank says nothing");
  });
});
