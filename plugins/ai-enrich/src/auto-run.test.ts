import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CellWrite, JsonValue } from "@repo/contract/crm/value-schema";
import type { PluginContext, PluginEventMap } from "@repo/plugin-sdk/server";
import { makeObject } from "@repo/plugin-sdk/testing";

import { AUTO_RUN_LIMIT_PER_MINUTE, autoRunOnCreate, takeAutoRunSlot } from "./auto-run";
import { makeContext } from "./testing/context";
import { makeAiAttribute, makeQueuedRun } from "./testing/fixtures";

/**
 * Record events reach handlers at least once (`api.events.on`): the auto-run handler does its
 * work once per event, however often it hears it. Its one effect on the record is a run started
 * with the event's id as its key, which the run engine starts once (`runs.start({ key })`, tested
 * against Postgres with the engine); it writes no cell itself, so a late redelivery can't put a
 * `queued` mark back over the run's results.
 */
describe("autoRunOnCreate", () => {
  const summary = makeAiAttribute("summary", { autoRun: true, prompt: "Sum up" });
  const object = makeObject();

  const harness = () => {
    const starts: { key: string | undefined; recordIds: JsonValue }[] = [];
    const cellWrites: CellWrite[] = [];
    const ctx: PluginContext = makeContext({
      ai: {
        model: () => Promise.resolve("anthropic/claude-sonnet-4.5"),
        modelId: () => Promise.resolve("anthropic/claude-sonnet-4.5"),
      },
      objects: {
        createAttribute: () => Promise.reject(new Error("unused")),
        get: () => Promise.resolve({ attributes: [summary], object }),
        list: () => Promise.reject(new Error("unused")),
      },
      records: {
        ...makeContext().records,
        setCells: ({ cells }) => {
          cellWrites.push(...cells);
          return Promise.resolve({ written: cells.length });
        },
      },
      runs: {
        start: ({ input, key }) => {
          starts.push({ key, recordIds: input.recordIds ?? null });
          return Promise.resolve(makeQueuedRun(`run-${starts.length}`));
        },
      },
    });
    return { cellWrites, ctx, starts };
  };

  it("starts the record's run keyed by the event, and writes no cell itself", async () => {
    const { cellWrites, ctx, starts } = harness();
    const event: PluginEventMap["record.created"] = { eventId: "event-1", object, recordId: "7" };
    await autoRunOnCreate({ ctx, event });
    await autoRunOnCreate({ ctx, event });
    assert.deepEqual(starts, [
      { key: "event-1", recordIds: ["7"] },
      { key: "event-1", recordIds: ["7"] },
    ]);
    assert.deepEqual(cellWrites, []);
  });
});

describe("takeAutoRunSlot", () => {
  it("allows a capped number of runs per minute, then resets", async () => {
    const { kv } = makeContext();
    const minute = 1_700_000_000_000;
    for (let index = 0; index < AUTO_RUN_LIMIT_PER_MINUTE; index += 1) {
      assert.equal(await takeAutoRunSlot(kv, minute), true);
    }
    assert.equal(await takeAutoRunSlot(kv, minute + 1000), false);
    assert.equal(await takeAutoRunSlot(kv, minute + 60_000), true);
  });
});
