import assert from "node:assert/strict";
import { test } from "node:test";

import { latestTurn, toBlocks } from "./thread-blocks.ts";
import type { ThreadItem, ToolCall } from "./thread-state.ts";

const says = (id: string, role: "agent" | "user") =>
  ({ id, kind: "message", role, streaming: false, text: id }) satisfies ThreadItem;

const DONE = { kind: "done", result: "" } as const;

const calls = (id: string, step: ToolCall["step"] = DONE) =>
  ({
    call: { id, input: {}, name: "records_list", runner: "dataembed", step },
    id,
    kind: "tool",
  }) satisfies ThreadItem;

const peek = (items: readonly ThreadItem[], asking = false) =>
  latestTurn(toBlocks(items), asking).map((block) =>
    block.kind === "message" ? block.item.id : block.calls.map(({ id }) => id),
  );

test("a peek shows only the last thing asked, with the latest two steps while there is no reply", () => {
  assert.deepEqual(
    peek([
      says("first", "user"),
      says("answer", "agent"),
      says("second", "user"),
      calls("one"),
      calls("two"),
      calls("three"),
    ]),
    ["second", ["two", "three"]],
  );
});

test("the reply takes the steps' place, except a call that waits on the person or failed", () => {
  const held = { approvalId: "a", kind: "held" } as const;
  const failed = { kind: "failed", result: "no" } as const;

  assert.deepEqual(peek([says("ask", "user"), calls("one"), says("reply", "agent")]), [
    "ask",
    "reply",
  ]);

  assert.deepEqual(
    peek([
      says("ask", "user"),
      calls("one"),
      calls("two", held),
      calls("three", failed),
      says("reply", "agent"),
    ]),
    ["ask", ["two", "three"], "reply"],
  );
});

test("a call from an earlier turn that waits on the person stays over the next question", () => {
  const held = { approvalId: "a", kind: "held" } as const;

  const thread = [
    says("ask", "user"),
    calls("one"),
    calls("two", held),
    says("reply", "agent"),
    says("why?", "user"),
  ];

  assert.deepEqual(peek(thread), [["two"], "why?"]);
  assert.deepEqual(peek(thread, true), [["two"]]);
});
