// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, describe, test } from "node:test";

import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import { z } from "zod";

import { dbSuiteSkip } from "../testing/db-suite";
import type { FakeAnthropic } from "../testing/fake-anthropic";
import { startFakeAnthropic } from "../testing/fake-anthropic";
import type { TestWorkspace } from "../testing/workspace-fixture";

const BYPASS = "protection-bypass-secret";

type EveAnswer = "healthy" | "failing" | "silent";

/** The code under test, loaded once the stand-in listens: `APP_URL` is fixed as it first loads. */
const loadSubject = async () => ({
  ai: await import("../ai/ai-settings"),
  runtime: await import("./runtime"),
  workspaces: await import("../testing/workspace-fixture"),
});

/** The copilot's state follows eve, read at the app's own origin: a stand-in for eve listens there. */
describe("the copilot's state follows eve", { skip: dbSuiteSkip }, () => {
  let subject: Awaited<ReturnType<typeof loadSubject>>;
  let fixture: TestWorkspace;
  let anthropic: FakeAnthropic;
  let answer: EveAnswer = "healthy";
  const probes: { bypass: string | string[] | undefined; path: string }[] = [];
  const eve = createServer((request, response) => {
    probes.push({ bypass: request.headers["x-vercel-protection-bypass"], path: request.url ?? "" });
    if (answer === "silent") {
      return;
    }
    response.writeHead(answer === "healthy" ? 200 : 500);
    response.end(answer === "healthy" ? '{"ok":true}' : "Internal Server Error");
  });

  const stateOf = async (id: string) => {
    const plugins = await subject.runtime.listPlugins(fixture.workspace);
    const plugin = plugins.find((entry) => entry.id === id);
    return [plugin?.state, plugin?.stateMessage];
  };

  before(async () => {
    eve.listen(0, "127.0.0.1");
    await once(eve, "listening");
    process.env.BETTER_AUTH_URL = `http://127.0.0.1:${z.object({ port: z.number() }).parse(eve.address()).port}`;
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET = BYPASS;
    subject = await loadSubject();
    fixture = await subject.workspaces.createTestWorkspace("Eve Owner");
    anthropic = await startFakeAnthropic("sk-ant-test");
  });

  after(async () => {
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET = "";
    await anthropic.stop();
    eve.closeAllConnections();
    eve.close();
    await fixture.remove();
    await subject.workspaces.closeTestPools();
  });

  test("while AI isn't configured it says that, and eve isn't asked", async () => {
    const [state, message] = await stateOf("copilot");
    assert.equal(state, "needs_configuration");
    assert.match(String(message), /AI is not configured/u);
    assert.deepEqual(probes, []);
  });

  test("ready while eve answers its health check on the app's origin", async () => {
    await subject.ai.setAiApiKey(fixture.workspace, {
      apiKey: "sk-ant-test",
      model: "claude-test",
      provider: "anthropic",
    });
    assert.deepEqual(await stateOf("copilot"), ["enabled", null]);
    assert.deepEqual(probes, [{ bypass: BYPASS, path: "/eve/v1/health" }]);
  });

  test("a failed answer reads as unavailable, not as something to configure", async () => {
    answer = "failing";
    assert.deepEqual(await stateOf("copilot"), ["unavailable", COPILOT_UNREACHABLE_MESSAGE]);
    answer = "healthy";
    assert.deepEqual(await stateOf("copilot"), ["enabled", null]);
  });

  test("an eve that hangs costs a few seconds, and nothing else's state", async () => {
    answer = "silent";
    const started = performance.now();
    const plugins = await subject.runtime.listPlugins(fixture.workspace);
    const waited = performance.now() - started;
    answer = "healthy";
    const stateOfId = (id: string) => plugins.find((plugin) => plugin.id === id)?.state;
    assert.equal(stateOfId("copilot"), "unavailable");
    assert.equal(stateOfId("kanban"), "enabled");
    assert.ok(waited < 5000, `the read waited ${waited} ms`);
  });

  test("turned off it is off, and eve isn't asked", async () => {
    await subject.runtime.setPluginEnabled(fixture.workspace, {
      enabled: false,
      pluginId: "copilot",
    });
    probes.length = 0;
    assert.deepEqual(await stateOf("copilot"), ["disabled", null]);
    assert.deepEqual(probes, []);
    await subject.runtime.setPluginEnabled(fixture.workspace, {
      enabled: true,
      pluginId: "copilot",
    });
  });

  test("listing actions never asks eve", async () => {
    answer = "failing";
    probes.length = 0;
    await subject.runtime.listPluginActions(fixture.workspace, {});
    assert.deepEqual(probes, []);
    answer = "healthy";
  });

  test("a refused connection reads the same as a failed answer", async () => {
    eve.closeAllConnections();
    eve.close();
    await once(eve, "close");
    assert.deepEqual(await stateOf("copilot"), ["unavailable", COPILOT_UNREACHABLE_MESSAGE]);
  });
});
