import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MockLanguageModelV4 } from "ai/test";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { ObjectSchema, PluginContext, RunHandle } from "@repo/plugin-sdk/server";

import { makeCellStore, makeRun } from "../testing/cell-store";
import { makeContext } from "../testing/context";
import { makeAiAttribute, makeAttribute } from "../testing/fixtures";
import type { FillJobInput } from "./job";
import { fillJob } from "./job";
import { AI_NOT_CONFIGURED } from "./scope";

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};

/** Answers every cell with the record's name upper-cased, read back from the prompt. */
const echoModel = () =>
  new MockLanguageModelV4({
    doGenerate: (options) => {
      const name = /Name: (?<name>\w+)/u.exec(JSON.stringify(options.prompt))?.groups?.name ?? "";
      const answer = { evidence: null, reasoning: "From the name.", value: name.toUpperCase() };
      return Promise.resolve({
        content: [{ text: JSON.stringify(answer), type: "text" }],
        finishReason: { raw: "stop", unified: "stop" },
        usage,
        warnings: [],
      });
    },
  });

const name = makeAttribute({ label: "Name", slug: "name" });
const shout = makeAiAttribute("shout", { prompt: "Shout {{name}}" });
const schema: ObjectSchema = {
  attributes: [name, shout],
  object: {
    approxRows: 3,
    canDelete: true,
    canInsert: true,
    canUpdate: true,
    color: null,
    dataSourceId: "source-1",
    description: null,
    icon: "building",
    id: "object-1",
    labelAttributeId: name.id,
    labelPlural: "Companies",
    labelSingular: "Company",
    origin: "managed",
    position: 0,
    primaryKey: ["id"],
    slug: "companies",
    sourceSchema: "ws_1",
    sourceTable: "companies",
  },
};
const rows = [
  { cells: {}, id: "1", values: { [name.id]: "acme", [shout.id]: null } },
  { cells: {}, id: "2", values: { [name.id]: "beta", [shout.id]: "ALREADY" } },
  { cells: {}, id: "3", values: { [name.id]: "gamma", [shout.id]: null } },
];

const contextWith = (records: PluginContext["records"], withModel = true) => {
  const model = echoModel();
  return makeContext({
    ai: {
      model: () => Promise.resolve(withModel ? model : null),
      modelId: () => Promise.resolve(withModel ? "openai/gpt-5" : null),
    },
    objects: {
      createAttribute: () => Promise.reject(new Error("unused")),
      get: () => Promise.resolve(schema),
      list: () => Promise.resolve([schema.object]),
    },
    records,
  });
};

/** Drives the job like the run engine: step until done, persisting a copy of the state. */
const runToEnd = async (ctx: PluginContext, input: FillJobInput, run: RunHandle) => {
  let state: JsonValue = null;
  for (let step = 0; step < 20; step += 1) {
    const parsed = state === null ? null : fillJob.state.parse(state);
    const outcome = await fillJob.step({ ctx, input, run, state: parsed });
    state = structuredClone(outcome.state);
    if (outcome.done) {
      return outcome.result ?? null;
    }
  }
  throw new Error("The job did not finish");
};

describe("fillJob", () => {
  it("scans the column page by page, filling only empty cells", async () => {
    const store = makeCellStore(rows);
    const { run } = makeRun();
    const result = await runToEnd(
      contextWith(store.records),
      { attributeIds: [shout.id], object: "object-1", onlyEmpty: true, recordIds: null },
      run,
    );
    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 2, processed: 3 });
    assert.deepEqual(
      store.rows.map((row) => row.values[shout.id]),
      ["ACME", "ALREADY", "GAMMA"],
    );
    assert.deepEqual(store.statuses(), { [`1:${shout.id}`]: "done", [`3:${shout.id}`]: "done" });
    const first = store.writes.find((write) => write.recordId === "1" && write.status === "done");
    assert.equal(first?.provenance?.model, "openai/gpt-5");
    assert.equal(first?.provenance?.reasoning, "From the name.");
  });

  it("recomputes explicit cells, even filled ones", async () => {
    const store = makeCellStore(rows);
    const { run } = makeRun();
    const result = await runToEnd(
      contextWith(store.records),
      { attributeIds: [shout.id], object: "object-1", onlyEmpty: false, recordIds: ["2"] },
      run,
    );
    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 1, processed: 1 });
    assert.equal(store.rows[1]?.values[shout.id], "BETA");
  });

  it("fails the run and its queued cells when AI isn't configured", async () => {
    const store = makeCellStore(rows);
    const { run } = makeRun();
    await assert.rejects(
      fillJob.step({
        ctx: contextWith(store.records, false),
        input: {
          attributeIds: [shout.id],
          object: "object-1",
          onlyEmpty: false,
          recordIds: ["1", "3"],
        },
        run,
        state: null,
      }),
      { message: AI_NOT_CONFIGURED },
    );
    assert.deepEqual(store.statuses(), {
      [`1:${shout.id}`]: "failed",
      [`3:${shout.id}`]: "failed",
    });
    assert.equal(store.writes[0]?.error, AI_NOT_CONFIGURED);
  });

  it("returns untouched cells to idle when cancelled", async () => {
    const store = makeCellStore(rows);
    // The step-start check passes, then the first cell starts, then cancellation lands.
    const { run } = makeRun(2);
    const result = await runToEnd(
      contextWith(store.records),
      {
        attributeIds: [shout.id],
        object: "object-1",
        onlyEmpty: false,
        recordIds: ["1", "2", "3"],
      },
      run,
    );
    assert.deepEqual(result, { cancelled: true, failed: 0, filled: 1, processed: 1 });
    assert.deepEqual(store.statuses(), {
      [`1:${shout.id}`]: "done",
      [`2:${shout.id}`]: "idle",
      [`3:${shout.id}`]: "idle",
    });
  });
});
