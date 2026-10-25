import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { describeToolCall, humanize } from "./tool-display";

describe("describeToolCall", () => {
  test("names the object a record tool works on, in each tense", () => {
    assert.deepEqual(describeToolCall("query_records", { object: "companies" }), {
      approval: "Search companies?",
      denied: "Didn't search companies",
      done: "Searched companies",
      failed: "Couldn't search companies",
      icon: "database",
      running: "Searching companies",
    });
  });

  test("asks before writes with the change in words", () => {
    assert.equal(
      describeToolCall("update_record", { object: "deals", recordId: "42", values: {} }).approval,
      "Update a record in deals?",
    );
    assert.equal(
      describeToolCall("delete_records", { object: "people", recordIds: ["1", "2", "3"] }).approval,
      "Delete 3 records from people?",
    );
    assert.equal(
      describeToolCall("delete_records", { object: "people", recordIds: ["1"] }).running,
      "Deleting 1 record from people",
    );
  });

  test("reads the workspace without an object, or one object's schema", () => {
    assert.equal(describeToolCall("describe_workspace", {}).running, "Reading the workspace");
    assert.equal(
      describeToolCall("describe_workspace", { object: "deals" }).done,
      "Read the deals schema",
    );
  });

  test("names plugin actions by their humanized id", () => {
    const display = describeToolCall("run_action", {
      actionId: "find-records",
      pluginId: "web-search",
    });
    assert.equal(display.running, "Running Find records");
    assert.equal(display.approval, "Run Find records?");
  });

  test("survives input that is still streaming or malformed", () => {
    assert.equal(describeToolCall("query_records").running, "Searching records");
    assert.equal(describeToolCall("query_records", '{"obj').running, "Searching records");
    assert.equal(describeToolCall("query_records", { object: 42 }).running, "Searching records");
  });

  test("falls back to the humanized tool name for tools it doesn't know", () => {
    const display = describeToolCall("load_skill", null);
    assert.equal(display.running, "Running Load skill");
    assert.equal(display.approval, "Allow Load skill?");
    assert.equal(display.icon, "tool");
  });
});

describe("humanize", () => {
  test("turns ids into sentence case", () => {
    assert.equal(humanize("find-records"), "Find records");
    assert.equal(humanize("describe_workspace"), "Describe workspace");
    assert.equal(humanize(""), "Tool");
  });
});
