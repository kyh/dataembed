import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";

import { createAttribute } from "../crm/attributes";
import { getObject } from "../crm/objects";
import { getRecord, setRecordCells } from "../crm/records";
import { startRun } from "../runs/engine";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { waitForSettledRun } from "../testing/runs";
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
  runPluginAction,
  updatePluginSettings,
} from "./runtime";
import { createRecord } from "../testing/records";

/**
 * The first-party plugins through the real runtime in a workspace with no AI and no search keys
 * (the test environment has neither): they report what they need, refuse to run with that
 * message, and a fill run that starts anyway fails cleanly instead of crashing.
 */
const AI_NOT_CONFIGURED =
  "AI is not configured for this workspace. Choose a model in Settings → AI & agents, then run the cells again.";
const NO_PROVIDER =
  "Add an Exa, Parallel or Firecrawl API key, or run the workspace model on the AI Gateway, to search the web.";
const NO_AI =
  "AI is not configured: this deployment has no AI Gateway key. Add your own Anthropic or OpenAI key in Settings → AI & agents.";

describe("first-party plugins without AI or search keys", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let companies: ObjectWithSchema;
  let aiAttributeId = "";

  before(async () => {
    for (const key of ["EXA_API_KEY", "PARALLEL_API_KEY", "FIRECRAWL_API_KEY"]) {
      process.env[key] = "";
    }
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
    companies = await getObject(fixture.workspace, "companies");
    const { attribute } = await createAttribute(fixture.workspace, {
      config: { plugin: { prompt: "What does {{name}} sell?" } },
      label: "Offering",
      object: companies.object.id,
      type: "ai-enrich/ai",
    });
    aiAttributeId = attribute.id;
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
        ["copilot", "default", "needs_configuration", NO_AI],
        ["ai-enrich", "default", "needs_configuration", NO_AI],
        ["web-search", "default", "needs_configuration", NO_PROVIDER],
        ["copilot-instructions", "default", "enabled", null],
      ],
    );
    assert.ok(plugins.every((plugin) => plugin.followsDefault));
    const webSearch = plugins.find((plugin) => plugin.id === "web-search");
    assert.deepEqual(
      webSearch?.secrets.map((secret) => [secret.key, secret.isSet, secret.envFallback]),
      [
        ["exaApiKey", false, false],
        ["firecrawlApiKey", false, false],
        ["parallelApiKey", false, false],
      ],
    );
    assert.deepEqual(await listPluginActions(fixture.workspace, { object: "companies" }), []);
  });

  test("each action says which object capabilities it needs", async () => {
    const plugins = await listPlugins(fixture.workspace);
    assert.deepEqual(
      plugins
        .filter((plugin) => plugin.actions.length > 0)
        .map((plugin) => [
          plugin.id,
          plugin.actions.map((action) => [action.id, action.target, action.requires]),
        ]),
      [
        [
          "ai-enrich",
          [
            ["run-cells", "records", []],
            ["run-column", "attribute", []],
            ["enrich-records", "records", []],
          ],
        ],
        [
          "web-search",
          [
            ["find-records", "object", ["insert"]],
            ["web-search", "workspace", []],
          ],
        ],
      ],
    );
  });

  test("find-records is refused with the configuration it needs", async () => {
    await assert.rejects(
      runPluginAction(fixture.workspace, {
        actionId: "find-records",
        input: { query: "Series A fintech startups in Berlin" },
        pluginId: "web-search",
        target: { object: "companies" },
      }),
      (error: Error) => hasCode("PRECONDITION_FAILED")(error) && error.message === NO_PROVIDER,
    );
  });

  test("a deployment search key makes web search ready without a workspace secret", async () => {
    process.env.EXA_API_KEY = "exa-from-env";
    try {
      const plugins = await listPlugins(fixture.workspace);
      const webSearch = plugins.find((plugin) => plugin.id === "web-search");
      assert.equal(webSearch?.state, "enabled");
      assert.equal(
        webSearch?.secrets.find((secret) => secret.key === "exaApiKey")?.envFallback,
        true,
      );
      const actions = await listPluginActions(fixture.workspace, { object: "companies" });
      assert.deepEqual(
        actions.map((action) => action.id),
        ["find-records"],
      );
    } finally {
      process.env.EXA_API_KEY = "";
    }
  });

  test("run-column is refused while AI isn't configured", async () => {
    await assert.rejects(
      runPluginAction(fixture.workspace, {
        actionId: "run-column",
        input: {},
        pluginId: "ai-enrich",
        target: { attributeId: aiAttributeId, object: "companies" },
      }),
      (error: Error) =>
        hasCode("PRECONDITION_FAILED")(error) && error.message.startsWith("AI is not configured"),
    );
  });

  test("a fill run without AI fails with an explanation and releases its cells", async () => {
    const nameId = companies.attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: { [nameId]: "Acme" },
    });
    await setRecordCells(fixture.workspace, {
      cells: [{ attributeId: aiAttributeId, recordId: record.id, status: "queued" }],
      object: "companies",
    });
    const run = await startRun({
      actionId: "run-cells",
      input: {
        attributeIds: [aiAttributeId],
        object: companies.object.id,
        onlyEmpty: false,
        recordIds: [record.id],
      },
      jobId: "fill",
      objectId: companies.object.id,
      pluginId: "ai-enrich",
      title: "Fill Offering",
      workspace: fixture.workspace,
    });
    const settled = await waitForSettledRun(run.id);
    assert.equal(settled.status, "failed");
    assert.equal(settled.error, AI_NOT_CONFIGURED);
    const { record: after_ } = await getRecord(fixture.workspace, {
      object: "companies",
      recordId: record.id,
    });
    assert.equal(after_.cells[aiAttributeId]?.status, "failed");
    assert.equal(after_.cells[aiAttributeId]?.error, AI_NOT_CONFIGURED);
  });

  test("contributes copilot instructions from enabled plugins", async () => {
    await updatePluginSettings(fixture.workspace, {
      pluginId: "copilot-instructions",
      settings: { instructions: "Always answer in British English." },
    });
    const text = await collectPluginInstructions(fixture.workspace);
    assert.match(text, /^## AI fields\n\nAI fields \(type ai-enrich\/ai\)/u);
    assert.match(text, /\n\n## Copilot instructions\n\nAlways answer in British English\.$/u);
  });
});
