import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { RunActionInput } from "@repo/contract/action/action-schema";

import { getRecord } from "../record/record-reads.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { createRecord } from "../testing/records.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  salesField,
} from "../testing/workspace.fixture.ts";

const desk = (call = "records.update") => ({
  actions: [
    {
      call: {
        input: {
          object: { $target: "object" },
          records: {
            $eachRecord: {
              recordId: { $target: "recordId" },
              values: { name: { $input: "name" } },
            },
          },
        },
        procedure: call,
      },
      description: "Give the companies one name.",
      icon: "type",
      id: "rename",
      objects: ["companies"],
      params: { name: { title: "Name", type: "string" } },
      target: "records",
      title: "Rename",
    },
    {
      call: {
        input: { object: "companies", records: [{ values: { name: { $input: "name" } } }] },
        procedure: "records.create",
      },
      description: "Add a company by its name.",
      icon: "building",
      id: "add-company",
      params: { name: { title: "Name", type: "string" } },
      target: "workspace",
      title: "Add a company",
    },
  ],
  description: "One-click work on companies.",
  icon: "zap",
  id: "ws-desk",
  name: "Desk",
});

describe("workspace plugin actions", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";
  let nameId = "";

  const owner = () => sessionClientFor(fixture.userId);
  const member = () => sessionClientFor(memberId);
  const workspace = () => ({ workspace: fixture.slug });

  const idsOf = async (client: ReturnType<typeof sessionClientFor>, object?: string) => {
    const { actions } = await client.actions.list({ ...workspace(), object });

    return actions.filter(({ pluginId }) => pluginId === "ws-desk").map(({ id }) => id);
  };

  before(async () => {
    fixture = await createTestWorkspace("Desk");
    memberId = await addMember(fixture.workspaceId, "member", "Mia");
    await connectSalesDemo(fixture.workspaceId);
    ({ id: nameId } = await salesField(fixture.workspaceId, "companies", "name"));
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("are listed where they run, for whoever sees the plugin, with their params as the input's schema", async () => {
    await owner().plugins.create({ ...workspace(), manifest: desk() });

    assert.deepEqual(await idsOf(owner(), "companies"), ["rename"]);
    assert.deepEqual(await idsOf(owner(), "people"), [], "only on the objects it names");
    assert.deepEqual(await idsOf(owner()), ["add-company"]);
    assert.deepEqual(await idsOf(member()), [], "only its maker's, so far");

    const { actions } = await owner().actions.list(workspace());
    const added = actions.find(({ id }) => id === "add-company");
    assert.deepEqual(added?.input.required, ["name"]);
    assert.equal(
      added?.calls,
      "records.create",
      "so the runner reads again what that call changes",
    );

    await owner().plugins.saveForEveryone({ ...workspace(), pluginId: "ws-desk" });
    assert.deepEqual(await idsOf(member(), "companies"), ["rename"]);
  });

  test("make their one call as whoever runs them, logged and undoable as theirs", async () => {
    const { record } = await createRecord(fixture.workspace, {
      object: "companies",
      values: { name: "Acme" },
    });

    const ran = await member().actions.run({
      ...workspace(),
      actionId: "rename",
      input: { name: "Acme Corp" },
      pluginId: "ws-desk",
      target: { object: "companies", recordIds: [record.id] },
    });

    assert.equal(ran.kind, "result");
    const read = await getRecord(fixture.workspace, { object: "companies", recordId: record.id });
    assert.equal(read.record.values[nameId], "Acme Corp");

    const { entries } = await owner().activity.list({
      ...workspace(),
      object: "companies",
      recordId: record.id,
    });

    assert.equal(entries[0]?.actor.id, memberId, "logged as the member who ran it");
    assert.equal(entries[0]?.undo.state, "undoable");
  });

  test("refuse input their params don't take, a target their kind doesn't, and calls a panel may not make", async () => {
    const run = async (patch: Partial<RunActionInput>) =>
      await owner().actions.run({
        ...workspace(),
        actionId: "rename",
        input: { name: "X" },
        pluginId: "ws-desk",
        target: { object: "companies", recordIds: ["1"] },
        ...patch,
      });

    await assert.rejects(run({ input: {} }), { message: /"Rename" can't take that input: name/u });
    await assert.rejects(
      run({ target: { field: "name", object: "companies", recordIds: ["1"] } }),
      { message: /not target\.field/u },
    );
    await assert.rejects(run({ target: { object: "people", recordIds: ["1"] } }), {
      message: /"Rename" runs on companies, not people\./u,
    });
    await assert.rejects(run({ actionId: "nope" }), hasCode("NOT_FOUND"));

    await assert.rejects(
      owner().plugins.update({ ...workspace(), manifest: desk("records.delete") }),
      {
        message:
          /actions\[0\]\.call\.procedure: records\.delete can't be undone, so an action may not call it/u,
      },
    );
  });
});
