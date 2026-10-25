import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import { takeAutoRunSlot, AUTO_RUN_LIMIT_PER_MINUTE } from "../auto-run";
import { makeAiAttribute, makeAttribute } from "../testing/fixtures";
import { findWebsiteAttribute, websiteUrl } from "../website";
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

describe("website grounding", () => {
  it("finds the website attribute by type, then slug", () => {
    assert.equal(
      findWebsiteAttribute([
        makeAttribute({ position: 1, slug: "linkedin", type: "url" }),
        makeAttribute({ position: 2, slug: "website", type: "url" }),
      ])?.slug,
      "website",
    );
    assert.equal(findWebsiteAttribute([makeAttribute({ slug: "domain" })])?.slug, "domain");
    assert.equal(findWebsiteAttribute([makeAttribute({ slug: "name" })]), null);
  });

  it("turns stored values into fetchable URLs", () => {
    assert.equal(websiteUrl("acme.com"), "https://acme.com/");
    assert.equal(websiteUrl(" http://acme.com/about "), "http://acme.com/about");
    assert.equal(websiteUrl("mailto:hi@acme.com"), null);
    assert.equal(websiteUrl(""), null);
  });
});

/** An in-memory stand-in for the plugin kv store. */
const memoryKv = () => {
  const store = new Map<string, JsonValue>();
  return {
    delete: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
    get: (key: string) => Promise.resolve(store.get(key) ?? null),
    set: (key: string, value: JsonValue) => {
      store.set(key, value);
      return Promise.resolve();
    },
  };
};

describe("takeAutoRunSlot", () => {
  it("allows a capped number of runs per minute, then resets", async () => {
    const kv = memoryKv();
    const minute = 1_700_000_000_000;
    for (let index = 0; index < AUTO_RUN_LIMIT_PER_MINUTE; index += 1) {
      assert.equal(await takeAutoRunSlot(kv, minute), true);
    }
    assert.equal(await takeAutoRunSlot(kv, minute + 1000), false);
    assert.equal(await takeAutoRunSlot(kv, minute + 60_000), true);
  });
});
