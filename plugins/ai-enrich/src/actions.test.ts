import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ObjectSchema, PluginContext, ResolvedTarget } from "@repo/plugin-sdk/server";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { enrichRecordsAction, runCellsAction } from "./actions";
import { makeCellStore } from "./testing/cell-store";
import { makeContext } from "./testing/context";
import { makeAiAttribute } from "./testing/fixtures";
import { jsonModel } from "./testing/model";

const name = makeAttribute({ label: "Name", slug: "name" });
const tier = makeAiAttribute("tier", { prompt: "Tier of {{name}}" });
const size = makeAiAttribute("size", { prompt: "Size of {{name}}" });
const schema: ObjectSchema = {
  attributes: [name, tier, size],
  object: makeObject({ labelAttributeId: name.id }),
};
const rows = ["acme", "beta"].map((value) => ({
  cells: {},
  id: value,
  values: { [name.id]: value, [tier.id]: "old", [size.id]: null },
}));

const model = jsonModel((prompt) =>
  Promise.resolve({
    evidence: null,
    reasoning: "From the name.",
    value: prompt.includes("Tier") ? "unfit" : "large",
  }),
);

const contextWith = (records: PluginContext["records"]) =>
  makeContext({
    ai: { model: () => Promise.resolve(model), modelId: () => Promise.resolve("openai/gpt-5") },
    objects: {
      createAttribute: () => Promise.reject(new Error("unused")),
      get: () => Promise.resolve(schema),
      list: () => Promise.resolve([schema.object]),
    },
    records,
  });

const target = (overrides: Partial<ResolvedTarget>): ResolvedTarget => ({
  attribute: null,
  attributes: schema.attributes,
  object: schema.object,
  recordIds: ["acme", "beta"],
  ...overrides,
});

const REFUSAL = "tier: Pick one of: gold, silver";
const refusingTier = () => makeCellStore(rows, (cell) => (cell.value === "unfit" ? REFUSAL : null));

describe("inline fills", () => {
  it("run-cells reports a value its field refused, without failing the action", async () => {
    const store = refusingTier();
    const outcome = await runCellsAction.execute({
      ctx: contextWith(store.records),
      input: {},
      target: target({ attribute: tier, recordIds: ["acme"] }),
    });
    const error = `The model's answer doesn't fit this field. ${REFUSAL}`;
    assert.deepEqual(outcome, {
      data: { failed: 1, filled: 0 },
      kind: "result",
      message: `Filled 0 of 1; 1 failed: ${error}`,
    });
    assert.equal(store.rows[0]?.cells[tier.id]?.status, "failed");
    assert.equal(store.rows[0]?.cells[tier.id]?.error, error);
    assert.equal(store.rows[0]?.values[tier.id], "old");
  });

  it("enrich-records keeps the record's other cells when one is refused", async () => {
    const store = refusingTier();
    const outcome = await enrichRecordsAction.execute({
      ctx: contextWith(store.records),
      input: {},
      target: target({ recordIds: ["acme"] }),
    });
    assert.equal(outcome.kind === "result" && outcome.message?.startsWith("Filled 1 of 2;"), true);
    assert.equal(store.rows[0]?.cells[tier.id]?.status, "failed");
    assert.equal(store.rows[0]?.cells[size.id]?.status, "done");
    assert.equal(store.rows[0]?.values[size.id], "large");
  });
});
