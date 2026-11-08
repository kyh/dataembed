import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { makeObject } from "@repo/plugin-sdk/testing";

import { FAN_OUT_AFTER, importTask } from "./task";

const object = makeObject();
const query = "Series A fintech startups in Berlin";

describe("the import task", () => {
  test("quotes the query whole, caps the count, and skips what is already there", () => {
    const task = importTask({ limit: 5, object, query });
    assert.match(task, /Find companies on the web.*\("companies"\)/u);
    assert.ok(task.includes(`<query>\n${query}\n</query>`));
    assert.match(task, /Add at most 5\./u);
    assert.match(task, /Skip one that is already there/u);
    assert.match(task, /activity_comment/u);
    assert.doesNotMatch(task, /workflow run/u, "a few records need no fan-out");
  });

  test("names only tools the catalog has", () => {
    const names = importTask({ limit: FAN_OUT_AFTER + 1, object, query }).match(
      /\b[a-z]+(?:_[a-z]+)+\b/gu,
    );
    assert.ok(names && names.length > 0);
    for (const name of names) {
      assert.ok(agentToolNamed(name), `${name} is no agent tool`);
    }
  });

  test("fans out past the threshold", () => {
    assert.match(importTask({ limit: FAN_OUT_AFTER + 1, object, query }), /start a workflow run/u);
  });
});
