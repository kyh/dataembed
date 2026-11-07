import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { EveMessage } from "eve/react";

import {
  agentCallsOf,
  callsFinishedSince,
  createFinishedCallTracker,
  finishedCallsIn,
} from "./copilot-writes";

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

const names = (calls: readonly { toolName: string }[]) => calls.map((call) => call.toolName);

describe("finishedCallsIn", () => {
  test("finds the calls whose output arrived, with their input, and only those", () => {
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
      { callId: "leave-1", input: {}, toolName: "workspace_leave" },
      { callId: "rename-1", input: {}, toolName: "workspace_rename" },
      { callId: "create-1", input: {}, toolName: "records_create" },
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
    assert.deepEqual(names(track([first, streaming])), ["records_create"]);

    // The same objects again (a chunk that changed nothing here): nothing new, nothing re-read —
    // even a part pushed into an unchanged message in place goes unread.
    firstParts.push(toolPart("records_delete", "delete-1", "output-available"));
    assert.deepEqual(track([first, streaming]), []);

    // eve replaces the message it changed: its call finished.
    const finished: EveMessage = {
      ...streaming,
      parts: [toolPart("records_update", "update-1", "output-available")],
    };
    assert.deepEqual(names(track([first, finished])), ["records_update"]);

    // Rebuilt messages (a replayed projection) are read again; only the call not yet reported
    // (the one pushed in place above) comes back.
    assert.deepEqual(names(track([{ ...first }, { ...finished }])), ["records_delete"]);
  });
});

const thread = () => crypto.randomUUID();

describe("callsFinishedSince", () => {
  test("a thread's first look finds its history, which changes nothing now", () => {
    const id = thread();
    const history = assistant([toolPart("records_create", "create-1", "output-available")]);
    assert.deepEqual(callsFinishedSince(id, [history]), []);

    const next = assistant([toolPart("records_update", "update-1", "output-available")]);
    assert.deepEqual(names(callsFinishedSince(id, [history, next])), ["records_update"]);
  });

  test("a call that finished while the conversation was closed counts when it opens again", () => {
    const id = thread();
    const approved = toolPart("views_update", "update-1", "input-available");
    assert.deepEqual(callsFinishedSince(id, [assistant([approved])]), []);

    // The panel closes and the turn goes on: the conversation replays as new messages on reopen.
    const replayed = [
      assistant([toolPart("views_update", "update-1", "output-available")]),
      assistant([toolPart("records_create", "create-1", "output-available")]),
    ];
    assert.deepEqual(names(callsFinishedSince(id, replayed)), ["views_update", "records_create"]);
    assert.deepEqual(
      callsFinishedSince(
        id,
        replayed.map((message) => ({ ...message })),
      ),
      [],
    );
  });

  test("threads don't share what they saw", () => {
    const calls = [assistant([toolPart("records_create", "create-1", "output-available")])];
    assert.deepEqual(callsFinishedSince(thread(), calls), []);
    assert.deepEqual(callsFinishedSince(thread(), calls), []);
  });
});

describe("agentCallsOf", () => {
  test("names each call's procedure by its tool, leaving out a tool the catalog doesn't know", () => {
    assert.deepEqual(
      agentCallsOf([
        { callId: "leave-1", input: {}, toolName: "workspace_leave" },
        { callId: "unknown-1", input: { a: 1 }, toolName: "not_a_tool" },
        { callId: "update-1", input: { object: "companies" }, toolName: "records_update" },
      ]),
      [
        { input: {}, path: ["workspace", "leave"] },
        { input: { object: "companies" }, path: ["records", "update"] },
      ],
    );
  });
});
