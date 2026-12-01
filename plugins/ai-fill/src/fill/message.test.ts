import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { makeField, makeObject } from "@repo/plugin-sdk/testing";

import { fillMessage, fillTotal } from "./message.ts";

const field = makeField({ label: "Industry", slug: "industry" });
const object = makeObject();
const prompt = "The company's industry, in two or three words";

describe("the fill message", () => {
  test("names the field, quotes the prompt whole, and keeps to that field", () => {
    const total = { count: 3, kind: "exact" } as const;
    const message = fillMessage({ field, object, prompt, selection: { kind: "empty", total } });
    assert.match(message, /Fill the field Industry \("industry", a text field\) of companies/u);
    assert.ok(message.includes(`<prompt>\n${prompt}\n</prompt>`));
    assert.match(message, /whose Industry is empty \(3\).*isEmpty/u);
    assert.match(message, /provenance/u);
    assert.match(message, /Change nothing else/u);
  });

  test("lists the selected records by id", () => {
    const recordIds = ["id-1", "id-2", "id-3"];
    const selection = { kind: "records", recordIds } as const;
    const message = fillMessage({ field, object, prompt, selection });
    assert.deepEqual(fillTotal(selection), { count: 3, kind: "exact" });
    assert.ok(message.includes(`by id:\n${recordIds.join("\n")}`));
  });

  test("a fill of every record says it replaces what is there, and how sure its count is", () => {
    const total = { count: 10_000, kind: "at_least" } as const;
    const message = fillMessage({ field, object, prompt, selection: { kind: "all", total } });
    assert.match(message, /\(10,000\+\), replacing what Industry holds now/u);
  });
});
