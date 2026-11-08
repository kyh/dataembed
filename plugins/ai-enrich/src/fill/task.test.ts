import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { FAN_OUT_AFTER, fillTask, fillTotal } from "./task";

const attribute = makeAttribute({ label: "Industry", slug: "industry" });
const object = makeObject();
const prompt = "The company's industry, in two or three words";

describe("the fill task", () => {
  test("names the field, quotes the prompt whole, and keeps to that field", () => {
    const task = fillTask({ attribute, object, prompt, scope: { kind: "empty", total: 3 } });
    assert.match(task, /Fill the field Industry \("industry", a text field\) of companies/u);
    assert.ok(task.includes(`<prompt>\n${prompt}\n</prompt>`));
    assert.match(task, /whose Industry is empty \(about 3\).*isEmpty/u);
    assert.match(task, /provenance/u);
    assert.match(task, /Change nothing else/u);
    assert.doesNotMatch(task, /workflow run/u, "a few records need no fan-out");
  });

  test("lists the selected records by id, and fans out past the threshold", () => {
    const recordIds = Array.from({ length: FAN_OUT_AFTER + 1 }, (_, index) => `id-${index}`);
    const scope = { kind: "records", recordIds } as const;
    const task = fillTask({ attribute, object, prompt, scope });
    assert.equal(fillTotal(scope), FAN_OUT_AFTER + 1);
    assert.ok(task.includes(`by id:\n${recordIds.join("\n")}`));
    assert.match(task, /start a workflow run/u);
  });

  test("a fill of every record says it replaces what is there", () => {
    const task = fillTask({ attribute, object, prompt, scope: { kind: "all", total: 5 } });
    assert.match(task, /replacing what Industry holds now/u);
  });
});
