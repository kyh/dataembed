import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it, mock } from "node:test";
import { setImmediate as settle, setTimeout as sleep } from "node:timers/promises";

import type { MockLanguageModelV4 } from "ai/test";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { ObjectSchema, PluginContext, RunHandle } from "@repo/plugin-sdk/server";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { makeCellStore, makeRun } from "../testing/cell-store";
import { makeContext } from "../testing/context";
import { makeAiAttribute } from "../testing/fixtures";
import { jsonModel } from "../testing/model";
import { cellsOf, queuedWrites } from "./fill-cells";
import type { FillJobInput } from "./job";
import { fillJob } from "./job";
import { AI_NOT_CONFIGURED } from "./scope";

/**
 * Answers every cell with the record's name upper-cased, read back from the prompt, once
 * `beforeAnswer` (told the name) settles.
 */
const echoModel = (beforeAnswer: (name: string) => Promise<void> = () => Promise.resolve()) =>
  jsonModel(async (prompt) => {
    const name = /Name: (?<name>\w+)/u.exec(prompt)?.groups?.name ?? "";
    await beforeAnswer(name);
    return { evidence: null, reasoning: "From the name.", value: name.toUpperCase() };
  });

const name = makeAttribute({ label: "Name", slug: "name" });
const shout = makeAiAttribute("shout", { prompt: "Shout {{name}}" });
const schema: ObjectSchema = {
  attributes: [name, shout],
  object: makeObject({ approxRows: 3, labelAttributeId: name.id }),
};
const rows = [
  { cells: {}, id: "1", values: { [name.id]: "acme", [shout.id]: null } },
  { cells: {}, id: "2", values: { [name.id]: "beta", [shout.id]: "ALREADY" } },
  { cells: {}, id: "3", values: { [name.id]: "gamma", [shout.id]: null } },
];

const contextWith = (
  records: PluginContext["records"],
  model: MockLanguageModelV4 | null = echoModel(),
) =>
  makeContext({
    ai: {
      model: () => Promise.resolve(model),
      modelId: () => Promise.resolve(model ? "openai/gpt-5" : null),
    },
    objects: {
      createAttribute: () => Promise.reject(new Error("unused")),
      get: () => Promise.resolve(schema),
      list: () => Promise.resolve([schema.object]),
    },
    records,
  });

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

/** A run over explicit cells: these records × the shout attribute. */
const explicit = (recordIds: string[]): FillJobInput => ({
  attributeIds: [shout.id],
  object: "object-1",
  onlyEmpty: false,
  recordIds,
});

/** Marks the records' shout cells queued, as an action does before it starts a run. */
const queue = (store: ReturnType<typeof makeCellStore>, recordIds: string[]) =>
  store.records.setCells({
    cells: queuedWrites(cellsOf(recordIds, [shout.id])),
    object: "object-1",
  });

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
    await queue(store, ["1", "3"]);
    // Another run finished record 3 in the meantime: its result stays.
    await store.records.setCells({
      cells: [{ attributeId: shout.id, error: null, recordId: "3", status: "done", value: "G" }],
      object: "object-1",
    });
    const { run } = makeRun();
    const outcome = await fillJob.step({
      ctx: contextWith(store.records, null),
      input: explicit(["1", "3"]),
      run,
      state: null,
    });
    // A failure the job reports, not a throw: the engine fails the run without retrying.
    assert.equal(outcome.failure, AI_NOT_CONFIGURED);
    assert.deepEqual(store.statuses(), {
      [`1:${shout.id}`]: "failed",
      [`3:${shout.id}`]: "done",
    });
    assert.equal(store.rows[0]?.cells[shout.id]?.error, AI_NOT_CONFIGURED);
    assert.equal(store.rows[2]?.values[shout.id], "G");
  });

  it("returns untouched cells to idle when cancelled", async () => {
    const store = makeCellStore(rows);
    await queue(store, ["1", "2", "3"]);
    // The step-start check passes, then the first cell starts, then cancellation lands.
    const { run } = makeRun(2);
    const result = await runToEnd(contextWith(store.records), explicit(["1", "2", "3"]), run);
    assert.deepEqual(result, { cancelled: true, failed: 0, filled: 1, processed: 1 });
    assert.deepEqual(store.statuses(), {
      [`1:${shout.id}`]: "done",
      [`2:${shout.id}`]: "idle",
      [`3:${shout.id}`]: "idle",
    });
  });

  it("fails only the cell whose value its field refuses, and fills the rest", async () => {
    const reason = "shout: Pick one of: ACME, GAMMA";
    const store = makeCellStore(rows, (cell) => (cell.value === "BETA" ? reason : null));
    const { log, run } = makeRun();
    const result = await runToEnd(contextWith(store.records), explicit(["1", "2", "3"]), run);
    assert.deepEqual(result, { cancelled: false, failed: 1, filled: 2, processed: 3 });
    assert.deepEqual(store.statuses(), {
      [`1:${shout.id}`]: "done",
      [`2:${shout.id}`]: "failed",
      [`3:${shout.id}`]: "done",
    });
    const error = `The model's answer doesn't fit this field. ${reason}`;
    assert.equal(store.rows[1]?.cells[shout.id]?.error, error);
    assert.equal(store.rows[1]?.values[shout.id], "ALREADY");
    assert.deepEqual(log, [`warn: 1 cell(s) failed: ${error}`, "info: Done: 2 filled, 1 failed."]);
  });

  it("skips the cells of a field that is gone, and fills the rest", async () => {
    const store = makeCellStore(rows, (cell) =>
      cell.recordId === "2" ? 'Companies has no attribute "shout".' : null,
    );
    const { log, run } = makeRun();
    const result = await runToEnd(contextWith(store.records), explicit(["1", "2", "3"]), run);
    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 2, processed: 3 });
    assert.deepEqual(store.statuses(), { [`1:${shout.id}`]: "done", [`3:${shout.id}`]: "done" });
    assert.deepEqual(log, ["info: Done: 2 filled, 0 failed."]);
  });

  it("skips a cell whose record goes while its model call is out, and fills the rest", async () => {
    const store = makeCellStore(rows);
    const model = echoModel((recordName) => {
      if (recordName === "beta") {
        store.rows.splice(1, 1);
      }
      return Promise.resolve();
    });
    const { log, run } = makeRun();
    const result = await runToEnd(
      contextWith(store.records, model),
      explicit(["1", "2", "3"]),
      run,
    );
    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 2, processed: 3 });
    assert.deepEqual(log, ["info: Done: 2 filled, 0 failed."]);
  });

  it("spends no model call on a cell whose record is gone", async () => {
    const asked: string[] = [];
    const model = echoModel((recordName) => {
      asked.push(recordName);
      return Promise.resolve();
    });
    const store = makeCellStore(rows);
    const deletedOnceRead: PluginContext["records"] = {
      ...store.records,
      getMany: async (options) => {
        const found = await store.records.getMany(options);
        store.rows.splice(1, 1);
        return found;
      },
    };
    const { run } = makeRun();
    const result = await runToEnd(
      contextWith(deletedOnceRead, model),
      explicit(["1", "2", "3"]),
      run,
    );
    assert.deepEqual(asked.toSorted(), ["acme", "gamma"]);
    assert.deepEqual(result, { cancelled: false, failed: 0, filled: 2, processed: 3 });
  });

  it("spends no model call on a cell whose field is gone", async () => {
    const asked: string[] = [];
    const model = echoModel((recordName) => {
      asked.push(recordName);
      return Promise.resolve();
    });
    const store = makeCellStore(rows, (cell) => (cell.recordId === "2" ? "gone" : null));
    const { run } = makeRun();
    await runToEnd(contextWith(store.records, model), explicit(["1", "2", "3"]), run);
    assert.deepEqual(asked.toSorted(), ["acme", "gamma"]);
  });

  it("throws what isn't a refusal typed for the cell's field", async () => {
    const failures = [
      new Error("connection reset"),
      Object.assign(new Error("A write of shout isn't a valid cell write."), {
        code: "BAD_REQUEST",
      }),
      Object.assign(new Error("Our database isn't available."), {
        code: "SERVICE_UNAVAILABLE",
        data: { attributeId: shout.id },
      }),
    ];
    for (const failure of failures) {
      const store = makeCellStore(rows);
      const { run } = makeRun();
      await assert.rejects(
        fillJob.step({
          ctx: contextWith({
            ...store.records,
            setCells: (options) =>
              options.cells[0]?.status === "done"
                ? Promise.reject(failure)
                : store.records.setCells(options),
          }),
          input: explicit(["1", "2", "3"]),
          run,
          state: null,
        }),
        failure,
      );
    }
  });
});

describe("fillJob.onAbandon", () => {
  const { onAbandon } = fillJob;
  const fourRows = ["1", "2", "3", "4"].map((id) => ({
    cells: {},
    id,
    values: { [name.id]: `company${id}`, [shout.id]: null },
  }));

  it("fails the queued cells of a run that never stepped, with the run's error", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(fourRows);
    await queue(store, ["1", "2", "3", "4"]);
    await onAbandon({
      ctx: contextWith(store.records),
      error: "The API key that started this run was revoked.",
      input: explicit(["1", "2", "3", "4"]),
      lastStepFailed: false,
      outcome: "failed",
      state: null,
    });
    for (const row of store.rows) {
      assert.equal(row.cells[shout.id]?.status, "failed");
      assert.equal(row.cells[shout.id]?.error, "The API key that started this run was revoked.");
    }
  });

  it("returns them to idle when the run was cancelled", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(fourRows);
    await queue(store, ["1", "2", "3", "4"]);
    await onAbandon({
      ctx: contextWith(store.records),
      error: null,
      input: explicit(["1", "2", "3", "4"]),
      lastStepFailed: false,
      outcome: "cancelled",
      state: null,
    });
    assert.deepEqual(
      store.rows.map((row) => [row.cells[shout.id]?.status, row.cells[shout.id]?.error]),
      Array.from({ length: 4 }, () => ["idle", null]),
    );
  });

  it("releases the in-flight batch's running cells and leaves its finished ones", async () => {
    assert.ok(onAbandon);
    const ids = Array.from({ length: 10 }, (_, index) => String(index + 1));
    const store = makeCellStore(
      ids.map((id) => ({ cells: {}, id, values: { [name.id]: `company${id}`, [shout.id]: null } })),
    );
    await queue(store, ids);
    // The step that never saved its state got through the first three cells of its batch.
    await store.records.setCells({
      cells: [
        { attributeId: shout.id, error: null, recordId: "1", status: "done", value: "ONE" },
        { attributeId: shout.id, error: "Model failed.", recordId: "2", status: "failed" },
        { attributeId: shout.id, error: null, recordId: "3", status: "running" },
      ],
      object: "object-1",
    });
    const state = fillJob.state.parse({
      cursor: null,
      exhausted: true,
      failed: 0,
      filled: 0,
      offset: 10,
      pending: ids.map((recordId) => ({ attributeId: shout.id, recordId })),
      processed: 0,
      total: 10,
    });
    await onAbandon({
      ctx: contextWith(store.records),
      error: null,
      input: explicit(ids),
      lastStepFailed: true,
      outcome: "failed",
      state,
    });
    assert.deepEqual(
      store.rows.map((row) => row.cells[shout.id]?.status),
      ["done", "failed", ...Array.from({ length: 8 }, () => "failed")],
    );
    assert.equal(store.rows[0]?.values[shout.id], "ONE");
    assert.equal(store.rows[1]?.cells[shout.id]?.error, "Model failed.");
    assert.equal(store.rows[2]?.cells[shout.id]?.error, "The run stopped.");
  });

  it("releases the cells a column scan's failed step loaded", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(rows);
    // The step loaded the first page (rows 1 and 2), started row 1 and finished row 2.
    await store.records.setCells({
      cells: [
        { attributeId: shout.id, error: null, recordId: "1", status: "running" },
        { attributeId: shout.id, error: null, recordId: "2", status: "done", value: "BETA" },
      ],
      object: "object-1",
    });
    await onAbandon({
      ctx: contextWith(store.records),
      error: "The provider is down",
      input: { attributeIds: [shout.id], object: "object-1", onlyEmpty: true, recordIds: null },
      lastStepFailed: true,
      outcome: "failed",
      state: null,
    });
    assert.deepEqual(store.statuses(), { [`1:${shout.id}`]: "failed", [`2:${shout.id}`]: "done" });
  });

  it("keeps releasing after a chunk can't be written", async () => {
    assert.ok(onAbandon);
    // 300 records × 2 attributes: two chunks of cells.
    const other = makeAiAttribute("whisper", { prompt: "Whisper {{name}}" });
    const ids = Array.from({ length: 300 }, (_, index) => String(index + 1));
    const store = makeCellStore(ids.map((id) => ({ cells: {}, id, values: {} })));
    await store.records.setCells({
      cells: queuedWrites(cellsOf(ids, [shout.id, other.id])),
      object: "object-1",
    });
    let calls = 0;
    const warnings: string[] = [];
    const serverLog = mock.method(console, "warn", () => null);
    try {
      await onAbandon({
        ctx: makeContext({
          log: { error: () => null, info: () => null, warn: (message) => warnings.push(message) },
          objects: {
            createAttribute: () => Promise.reject(new Error("unused")),
            get: () => Promise.resolve({ ...schema, attributes: [name, shout, other] }),
            list: () => Promise.resolve([schema.object]),
          },
          records: {
            ...store.records,
            setCells: (options) => {
              calls += 1;
              return calls === 1
                ? Promise.reject(new Error("connection reset"))
                : store.records.setCells(options);
            },
          },
        }),
        error: null,
        input: { ...explicit(ids), attributeIds: [shout.id, other.id] },
        lastStepFailed: false,
        outcome: "cancelled",
        state: null,
      });
      assert.equal(calls, 2);
      const statuses = Object.values(store.statuses());
      assert.equal(statuses.filter((status) => status === "queued").length, 500);
      assert.equal(statuses.filter((status) => status === "idle").length, 100);
      // The run log gets safe words; the raw errors go to the server log.
      assert.deepEqual(warnings, ["500 cells couldn't be released; run them again to clear them."]);
      assert.equal(serverLog.mock.callCount(), 1);
    } finally {
      serverLog.mock.restore();
    }
  });

  it("leaves a cell another run finished, anywhere in the saved queue", async () => {
    assert.ok(onAbandon);
    const ids = Array.from({ length: 20 }, (_, index) => String(index + 1));
    const store = makeCellStore(
      ids.map((id) => ({ cells: {}, id, values: { [name.id]: `company${id}`, [shout.id]: null } })),
    );
    await queue(store, ids);
    // Run A finished records 1-8 and saved 9-20 as its queue; another run then finished record 20.
    await store.records.setCells({
      cells: ids.slice(0, 8).map((recordId) => ({
        attributeId: shout.id,
        error: null,
        recordId,
        status: "done" as const,
        value: `A${recordId}`,
      })),
      object: "object-1",
    });
    await store.records.setCells({
      cells: [
        { attributeId: shout.id, error: null, recordId: "20", status: "done", value: "FRESH" },
      ],
      object: "object-1",
    });
    const state = fillJob.state.parse({
      cursor: null,
      exhausted: true,
      failed: 0,
      filled: 8,
      offset: 20,
      pending: ids.slice(8).map((recordId) => ({ attributeId: shout.id, recordId })),
      processed: 8,
      total: 20,
    });
    await onAbandon({
      ctx: contextWith(store.records),
      error: "The provider is down",
      input: explicit(ids),
      lastStepFailed: true,
      outcome: "failed",
      state,
    });
    assert.deepEqual(
      store.rows.map((row) => row.cells[shout.id]?.status),
      [
        ...Array.from({ length: 8 }, () => "done"),
        ...Array.from({ length: 11 }, () => "failed"),
        "done",
      ],
    );
    assert.equal(store.rows[19]?.values[shout.id], "FRESH");
    assert.equal(store.rows[18]?.cells[shout.id]?.error, "The provider is down");
  });

  it("doesn't fail finished cells when no state was saved", async () => {
    assert.ok(onAbandon);
    const ids = Array.from({ length: 12 }, (_, index) => String(index + 1));
    const store = makeCellStore(
      ids.map((id) => ({ cells: {}, id, values: { [name.id]: `company${id}`, [shout.id]: null } })),
    );
    await queue(store, ids);
    // No state was ever saved; another run has since finished records 2 and 11.
    await store.records.setCells({
      cells: ["2", "11"].map((recordId) => ({
        attributeId: shout.id,
        error: null,
        recordId,
        status: "done" as const,
        value: `B${recordId}`,
      })),
      object: "object-1",
    });
    await onAbandon({
      ctx: contextWith(store.records),
      error: "The provider is down",
      input: explicit(ids),
      lastStepFailed: true,
      outcome: "failed",
      state: null,
    });
    assert.deepEqual(
      store.rows.map((row) => row.cells[shout.id]?.status),
      ids.map((id) => (id === "2" || id === "11" ? "done" : "failed")),
    );
    assert.deepEqual(
      [store.rows[1]?.values[shout.id], store.rows[10]?.values[shout.id]],
      ["B2", "B11"],
    );
  });

  it("doesn't scan the next page when the engine ended the run without a step", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(fourRows);
    // Run B, over the same column, holds the first page's cells.
    await store.records.setCells({
      cells: [
        { attributeId: shout.id, error: null, recordId: "1", status: "queued" },
        { attributeId: shout.id, error: null, recordId: "2", status: "running" },
      ],
      object: "object-1",
    });
    const before = store.writes.length;
    await onAbandon({
      ctx: contextWith(store.records),
      error: "AI attributes was turned off for this workspace.",
      input: { attributeIds: [shout.id], object: "object-1", onlyEmpty: false, recordIds: null },
      lastStepFailed: false,
      outcome: "failed",
      state: null,
    });
    assert.equal(store.writes.length, before);
    assert.deepEqual(
      store.rows.map((row) => row.cells[shout.id]?.status),
      ["queued", "running", undefined, undefined],
    );
  });

  it("doesn't scan the next page while the saved queue still had cells", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(fourRows);
    // This run loaded page 1, finished record 1 and saved record 2 as its queue; its next step
    // started record 2 and threw. Run B, over the same column, holds page 2.
    await store.records.setCells({
      cells: [
        { attributeId: shout.id, error: null, recordId: "1", status: "done", value: "ONE" },
        { attributeId: shout.id, error: null, recordId: "2", status: "running" },
        { attributeId: shout.id, error: null, recordId: "3", status: "queued" },
        { attributeId: shout.id, error: null, recordId: "4", status: "queued" },
      ],
      object: "object-1",
    });
    const state = fillJob.state.parse({
      cursor: "2",
      exhausted: false,
      failed: 0,
      filled: 1,
      offset: 0,
      pending: [{ attributeId: shout.id, recordId: "2" }],
      processed: 1,
      total: 4,
    });
    await onAbandon({
      ctx: contextWith(store.records),
      error: "The provider is down",
      input: { attributeIds: [shout.id], object: "object-1", onlyEmpty: false, recordIds: null },
      lastStepFailed: true,
      outcome: "failed",
      state,
    });
    assert.deepEqual(
      store.rows.map((row) => row.cells[shout.id]?.status),
      ["done", "failed", "queued", "queued"],
    );
    assert.equal(store.rows[1]?.cells[shout.id]?.error, "The provider is down");
  });

  it("releases the page a failed step loaded when its retry was refused", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(fourRows);
    // The step loaded and queued page 1, started record 1 and threw; the engine then refused
    // its retry, so the saved state is still the one from before that page.
    await store.records.setCells({
      cells: queuedWrites(cellsOf(["1", "2"], [shout.id])),
      object: "object-1",
    });
    await store.records.setCells({
      cells: [{ attributeId: shout.id, error: null, recordId: "1", status: "running" }],
      object: "object-1",
    });
    const state = fillJob.state.parse({
      cursor: null,
      exhausted: false,
      failed: 0,
      filled: 0,
      offset: 0,
      pending: [],
      processed: 0,
      total: null,
    });
    const refusal = "AI attributes was turned off for this workspace.";
    await onAbandon({
      ctx: contextWith(store.records),
      error: refusal,
      input: { attributeIds: [shout.id], object: "object-1", onlyEmpty: false, recordIds: null },
      lastStepFailed: true,
      outcome: "failed",
      state,
    });
    assert.deepEqual(
      store.rows.map((row) => [row.cells[shout.id]?.status, row.cells[shout.id]?.error]),
      [
        ["failed", refusal],
        ["failed", refusal],
        [undefined, undefined],
        [undefined, undefined],
      ],
    );
  });

  it("leaves filled cells on the next page alone when the scan only fills empty ones", async () => {
    assert.ok(onAbandon);
    const store = makeCellStore(rows);
    // The failed step started record 1; another run is recomputing record 2, which has a value.
    await store.records.setCells({
      cells: [
        { attributeId: shout.id, error: null, recordId: "1", status: "running" },
        { attributeId: shout.id, error: null, recordId: "2", status: "queued" },
      ],
      object: "object-1",
    });
    await onAbandon({
      ctx: contextWith(store.records),
      error: "The provider is down",
      input: { attributeIds: [shout.id], object: "object-1", onlyEmpty: true, recordIds: null },
      lastStepFailed: true,
      outcome: "failed",
      state: null,
    });
    assert.deepEqual(store.statuses(), {
      [`1:${shout.id}`]: "failed",
      [`2:${shout.id}`]: "queued",
    });
  });

  it("starts no model call once a failed step's run has ended", async () => {
    assert.ok(onAbandon);
    const ids = Array.from({ length: 8 }, (_, index) => String(index + 1));
    const store = makeCellStore(
      ids.map((id) => ({ cells: {}, id, values: { [name.id]: `company${id}`, [shout.id]: null } })),
    );
    await queue(store, ids);
    // Every model call but record 2's is held until the test opens the gate; record 2's result
    // write then fails, which fails the step while records 1, 3 and 4 are still in flight.
    const events = new EventTarget();
    const gateOpened = once(events, "gate");
    const resultWriteFailed = once(events, "write-failed");
    const modelCalls: string[] = [];
    const model = echoModel(async (recordName) => {
      modelCalls.push(recordName);
      if (recordName !== "company2") {
        await gateOpened;
      }
    });
    const failingResultWrite: PluginContext["records"] = {
      ...store.records,
      setCells: (options) => {
        const [cell] = options.cells;
        if (cell?.recordId === "2" && cell.status === "done") {
          events.dispatchEvent(new Event("write-failed"));
          return Promise.reject(new Error("connection reset"));
        }
        return store.records.setCells(options);
      },
    };
    const { run } = makeRun();
    const stepFailed = assert.rejects(
      fillJob.step({
        ctx: contextWith(failingResultWrite, model),
        input: explicit(ids),
        run,
        state: null,
      }),
      { message: "connection reset" },
    );
    await resultWriteFailed;
    await settle();
    events.dispatchEvent(new Event("gate"));
    await stepFailed;

    // The engine then refuses the retry (the plugin was turned off) and ends the run, with no
    // state saved: the step that failed was the first.
    const refusal = "AI attributes was turned off for this workspace.";
    await onAbandon({
      ctx: contextWith(store.records),
      error: refusal,
      input: explicit(ids),
      lastStepFailed: true,
      outcome: "failed",
      state: null,
    });
    const ended = store.rows.map((row) => [
      row.cells[shout.id]?.status,
      row.cells[shout.id]?.error,
    ]);
    await sleep(20);

    assert.deepEqual(modelCalls, ["company1", "company2", "company3", "company4"]);
    assert.deepEqual(
      store.rows.map((row) => [row.cells[shout.id]?.status, row.cells[shout.id]?.error]),
      ended,
    );
    // The three cells in flight alongside record 2 finished before the step threw; every other
    // cell ends failed with the refusal.
    assert.deepEqual(
      ended,
      ids.map((id) => (["1", "3", "4"].includes(id) ? ["done", null] : ["failed", refusal])),
    );
  });
});
