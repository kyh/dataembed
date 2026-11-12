// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { AgentModel } from "@repo/contract/ai/ai-schema";
import { ORPCError } from "@orpc/server";

import { dbSuiteSkip } from "../testing/db-suite";
import { sessionClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import {
  AGENT_MODEL,
  listAgentModels,
  searchesNatively,
  setAgentModel,
  workspaceModel,
} from "./models";

const SERVED: readonly AgentModel[] = [
  { id: AGENT_MODEL, name: "Claude Opus 5.5", pricing: { input: 5, output: 25 }, searches: true },
  { id: "openai/gpt-5.5", name: "GPT-5.5", pricing: null, searches: true },
];
const catalog = () => Promise.resolve(SERVED);
const noGateway = () => Promise.resolve(null);

const refusalOf = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    assert.ok(error instanceof ORPCError, String(error));
    return error.code;
  }
  return assert.fail("it was set");
};

test("a model searches with its vendor's own search, Gemini's from Gemini 3 on", () => {
  for (const id of [
    AGENT_MODEL,
    "openai/gpt-5.5",
    "google/gemini-3-pro",
    "google/gemini-3.5-flash",
  ]) {
    assert.ok(searchesNatively(id), id);
  }
  for (const id of ["google/gemini-2.5-pro", "google/gemini-pro", "xai/grok-5", "meta/llama-4"]) {
    assert.ok(!searchesNatively(id), id);
  }
});

describe("the agents' model", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("unset, agents run the default", async () => {
    assert.equal(await workspaceModel(fixture.organizationId), AGENT_MODEL);
    assert.deepEqual(await listAgentModels(fixture.workspace, catalog), {
      defaultModel: AGENT_MODEL,
      model: null,
      models: SERVED,
      unavailable: null,
    });
  });

  test("without the gateway it lists none, says why, and only the default can be chosen", async () => {
    const { models, unavailable } = await listAgentModels(fixture.workspace, noGateway);
    assert.deepEqual(models, []);
    assert.match(unavailable ?? "", /AI isn't available/u);
    const code = await refusalOf(setAgentModel(fixture.workspace, "openai/gpt-5.5", noGateway));
    assert.equal(code, "PRECONDITION_FAILED");
    assert.deepEqual(await setAgentModel(fixture.workspace, null, noGateway), {
      defaultModel: AGENT_MODEL,
      model: null,
    });
  });

  test("an admin's choice runs from the next model call, until they go back to the default", async () => {
    assert.deepEqual(await setAgentModel(fixture.workspace, "openai/gpt-5.5", catalog), {
      defaultModel: AGENT_MODEL,
      model: "openai/gpt-5.5",
    });
    assert.equal(await workspaceModel(fixture.organizationId), "openai/gpt-5.5");
    const { model } = await listAgentModels(fixture.workspace, catalog);
    assert.equal(model, "openai/gpt-5.5");

    await setAgentModel(fixture.workspace, null, catalog);
    assert.equal(await workspaceModel(fixture.organizationId), AGENT_MODEL);
  });

  test("a model the gateway doesn't serve is refused, and the choice stays", async () => {
    await setAgentModel(fixture.workspace, "openai/gpt-5.5", catalog);
    const code = await refusalOf(setAgentModel(fixture.workspace, "acme/unknown", catalog));
    assert.equal(code, "BAD_REQUEST");
    assert.equal(await workspaceModel(fixture.organizationId), "openai/gpt-5.5");
  });

  test("a member can't choose it", async () => {
    const memberId = await addMember(fixture.organizationId, "member");
    const code = await refusalOf(
      sessionClientFor(memberId).ai.setModel({ model: null, workspace: fixture.slug }),
    );
    assert.equal(code, "FORBIDDEN");
  });
});
