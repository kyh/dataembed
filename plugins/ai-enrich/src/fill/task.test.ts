import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { fillTask, fillTotal } from "./task";

const attribute = makeAttribute({ label: "Industry", slug: "industry" });
const object = makeObject();
const prompt = "The company's industry, in two or three words";

describe("the fill task", () => {
  test("names the field, quotes the prompt whole, and keeps to that field", () => {
    const total = { count: 3, kind: "exact" } as const;
    const task = fillTask({ attribute, object, prompt, scope: { kind: "empty", total } });
    assert.match(task, /Fill the field Industry \("industry", a text field\) of companies/u);
    assert.ok(task.includes(`<prompt>\n${prompt}\n</prompt>`));
    assert.match(task, /whose Industry is empty \(3\).*isEmpty/u);
    assert.match(task, /provenance/u);
    assert.match(task, /Change nothing else/u);
  });

  test("lists the selected records by id", () => {
    const recordIds = ["id-1", "id-2", "id-3"];
    const scope = { kind: "records", recordIds } as const;
    const task = fillTask({ attribute, object, prompt, scope });
    assert.deepEqual(fillTotal(scope), { count: 3, kind: "exact" });
    assert.ok(task.includes(`by id:\n${recordIds.join("\n")}`));
  });

  test("a fill of every record says it replaces what is there, and how sure its count is", () => {
    const total = { count: 10_000, kind: "at_least" } as const;
    const task = fillTask({ attribute, object, prompt, scope: { kind: "all", total } });
    assert.match(task, /\(10,000\+\), replacing what Industry holds now/u);
  });
});
