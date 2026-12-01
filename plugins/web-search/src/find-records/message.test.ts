import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { makeObject } from "@repo/plugin-sdk/testing";

import { findRecordsMessage } from "./message.ts";

const object = makeObject();
const query = "Series A fintech startups in Berlin";

describe("the find-records message", () => {
  test("quotes the query whole, caps the count, and skips what is already there", () => {
    const message = findRecordsMessage({ limit: 5, object, query });
    assert.match(message, /Find companies on the web.*\("companies"\)/u);
    assert.ok(message.includes(`<query>\n${query}\n</query>`));
    assert.match(message, /Add at most 5\./u);
    assert.match(message, /Skip one that is already there/u);
    assert.match(message, /activity_add_note/u);
  });

  test("names only tools the catalog has", () => {
    const names = findRecordsMessage({ limit: 5, object, query }).match(/\b[a-z]+(?:_[a-z]+)+\b/gu);
    assert.ok(names && names.length > 0);

    for (const name of names) {
      assert.ok(agentToolNamed(name), `${name} is no agent tool`);
    }
  });
});
