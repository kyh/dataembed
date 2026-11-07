// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";

import { COPILOT_OFF_MESSAGE, copilotIsOn } from "../agent-tools/copilot-auth";
import { setPluginEnabled } from "../plugins/runtime";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";

/**
 * The copilot's procedures while its plugin is off: nothing reaches eve (no conversation starts,
 * no token is minted), and a person's threads can still be listed.
 */
describe("the copilot's procedures follow its plugin", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  const client = () =>
    routerClientFor(
      { kind: "session", session: fakeSession({ userId: fixture.userId }) },
      new Headers({ [WORKSPACE_HEADER]: fixture.slug }),
    );

  before(async () => {
    fixture = await createTestWorkspace("Copilot Owner");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("on by default: a token is refused only for a thread that isn't the person's", async () => {
    assert.equal(await copilotIsOn(fixture.organizationId), true);
    await assert.rejects(
      client().agent.token({ threadId: randomUUID() }),
      hasCode("NOT_FOUND", "No such thread."),
    );
  });

  test("off: no token and no new conversation, while the threads still list", async () => {
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "copilot" });
    assert.equal(await copilotIsOn(fixture.organizationId), false);
    await assert.rejects(
      client().agent.token({ threadId: randomUUID() }),
      hasCode("FORBIDDEN", COPILOT_OFF_MESSAGE),
    );
    // Refused before AI readiness is even read (it isn't configured here).
    await assert.rejects(
      client().agent.startThread({ message: "Hello" }),
      hasCode("FORBIDDEN", COPILOT_OFF_MESSAGE),
    );
    assert.deepEqual(await client().agent.listThreads({}), { threads: [] });
  });

  test("on again: the guard lets calls through", async () => {
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "copilot" });
    assert.equal(await copilotIsOn(fixture.organizationId), true);
    await assert.rejects(
      client().agent.startThread({ message: "Hello" }),
      hasCode("PRECONDITION_FAILED"),
    );
  });
});
