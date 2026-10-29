import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { EveMessage } from "eve/react";

import { createFinishedCallTracker, finishedCallsIn, readsChangedBy } from "./copilot-writes";

const assistant = (parts: EveMessage["parts"]): EveMessage => ({
  id: crypto.randomUUID(),
  parts,
  role: "assistant",
});

const toolPart = (
  toolName: string,
  toolCallId: string,
  state: "input-available" | "output-available" | "output-error",
): EveMessage["parts"][number] => {
  if (state === "output-available") {
    return { input: {}, output: { left: true }, state, toolCallId, toolName, type: "dynamic-tool" };
  }
  if (state === "output-error") {
    return { errorText: "No", input: {}, state, toolCallId, toolName, type: "dynamic-tool" };
  }
  return { input: {}, state, toolCallId, toolName, type: "dynamic-tool" };
};

describe("finishedCallsIn", () => {
  test("finds the calls whose output arrived, and only those", () => {
    const messages = [
      {
        id: "question",
        parts: [{ text: "Leave", type: "text" }],
        role: "user",
      } satisfies EveMessage,
      assistant([
        toolPart("workspace_leave", "leave-1", "output-available"),
        toolPart("workspace_delete", "delete-1", "input-available"),
        toolPart("workspace_delete", "delete-2", "output-error"),
        toolPart("workspace_rename", "rename-1", "output-available"),
      ]),
      assistant([toolPart("records_create", "create-1", "output-available")]),
    ];
    assert.deepEqual(finishedCallsIn(messages), [
      { callId: "leave-1", toolName: "workspace_leave" },
      { callId: "rename-1", toolName: "workspace_rename" },
      { callId: "create-1", toolName: "records_create" },
    ]);
    assert.deepEqual(finishedCallsIn([]), []);
  });
});

describe("createFinishedCallTracker", () => {
  test("returns each finished call once, reading only the messages eve changed", () => {
    const track = createFinishedCallTracker();
    const firstParts = [toolPart("records_create", "create-1", "output-available")];
    const first = assistant(firstParts);
    const streaming = assistant([toolPart("records_update", "update-1", "input-available")]);
    assert.deepEqual(track([first, streaming]), [
      { callId: "create-1", toolName: "records_create" },
    ]);

    // The same objects again (a chunk that changed nothing here): nothing new, nothing re-read —
    // even a part pushed into an unchanged message in place goes unread.
    firstParts.push(toolPart("records_delete", "delete-1", "output-available"));
    assert.deepEqual(track([first, streaming]), []);

    // eve replaces the message it changed: its call finished.
    const finished: EveMessage = {
      ...streaming,
      parts: [toolPart("records_update", "update-1", "output-available")],
    };
    assert.deepEqual(track([first, finished]), [
      { callId: "update-1", toolName: "records_update" },
    ]);

    // Rebuilt messages (a replayed projection) are read again; only the call not yet reported
    // (the one pushed in place above) comes back.
    assert.deepEqual(track([{ ...first }, { ...finished }]), [
      { callId: "delete-1", toolName: "records_delete" },
    ]);
  });
});

describe("readsChangedBy", () => {
  test("a write refreshes the reads of its namespace and what they feed", () => {
    assert.deepEqual(readsChangedBy("records_create"), ["records", "workspace"]);
    assert.deepEqual(readsChangedBy("workspace_rename"), ["workspace"]);
    assert.deepEqual(readsChangedBy("attributes_create"), ["objects", "records"]);
    assert.deepEqual(readsChangedBy("plugins_run_action"), ["plugins", "records", "runs"]);
  });

  test("reads and tools the catalog doesn't know refresh nothing", () => {
    assert.deepEqual(readsChangedBy("records_list"), []);
    assert.deepEqual(readsChangedBy("workspace_members"), []);
    assert.deepEqual(readsChangedBy("not_a_tool"), []);
  });
});
