import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PluginContext } from "@repo/plugin-sdk/server";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { makeCellStore } from "../testing/cell-store";
import { makeContext } from "../testing/context";
import { makeAiAttribute } from "../testing/fixtures";
import { jsonModel } from "../testing/model";
import { describeRecord } from "./compute-cell";
import { cellsOf, fillCells } from "./fill-cells";

describe("describeRecord", () => {
  const name = makeAttribute({ label: "Name", slug: "name" });
  const notes = makeAttribute({ label: "Notes", slug: "notes" });
  const secret = makeAttribute({ isHidden: true, label: "Secret", slug: "secret" });
  const summary = makeAiAttribute("summary", { prompt: "Sum up" });
  const attributes = [name, notes, secret, summary];

  it("lists visible, non-empty values except the cell being filled", () => {
    const record = {
      cells: {},
      id: "1",
      values: { [name.id]: "Acme", [notes.id]: null, [secret.id]: "x", [summary.id]: "Old" },
    };
    assert.equal(describeRecord(attributes, record, summary.id), "- Name: Acme");
  });

  it("says so when the record has nothing yet", () => {
    assert.equal(
      describeRecord(attributes, { cells: {}, id: "1", values: {} }, summary.id),
      "(no values yet)",
    );
  });
});

describe("fillCells", () => {
  it("fails a cell of an invalid config, and skips one whose record went meanwhile", async () => {
    const broken = makeAiAttribute("broken", { outputType: "nonsense" });
    const store = makeCellStore([
      { cells: {}, id: "1", values: {} },
      { cells: {}, id: "2", values: {} },
    ]);
    const deletedOnceRead: PluginContext["records"] = {
      ...store.records,
      getMany: async (options) => {
        const found = await store.records.getMany(options);
        store.rows.splice(1, 1);
        return found;
      },
    };

    const { failed, filled, firstError, skipped } = await fillCells({
      cells: cellsOf(["1", "2"], [broken.id]),
      isCancelled: () => Promise.resolve(false),
      scope: {
        attributes: [broken],
        ctx: makeContext({ records: deletedOnceRead }),
        model: jsonModel(() => Promise.reject(new Error("No model call for an invalid config"))),
        modelId: null,
        object: makeObject({}),
      },
    });

    assert.deepEqual({ failed, filled, skipped }, { failed: 1, filled: 0, skipped: 1 });
    assert.match(firstError ?? "", /configuration is invalid/u);
  });
});

describe("cellsOf", () => {
  it("crosses records with attributes, row by row", () => {
    assert.deepEqual(cellsOf(["r1", "r2"], ["a", "b"]), [
      { attributeId: "a", recordId: "r1" },
      { attributeId: "b", recordId: "r1" },
      { attributeId: "a", recordId: "r2" },
      { attributeId: "b", recordId: "r2" },
    ]);
  });
});
