import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeAttribute } from "@repo/plugin-sdk/testing";

import { makeAiAttribute } from "../testing/fixtures";
import { describeRecord } from "./compute-cell";
import { cellsOf } from "./fill-cells";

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
