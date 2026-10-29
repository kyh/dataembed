import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { QueryObserver } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { EveMessage } from "eve/react";

import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import {
  applyCopilotWrites,
  createFinishedCallTracker,
  finishedCallsIn,
  leavesWorkspace,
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

/** A read the page beside the copilot shows; `fetches` counts its requests after its load. */
const showRead = async (queryClient: QueryClient, queryKey: QueryKey) => {
  let fetches = 0;
  const observer = new QueryObserver(queryClient, {
    queryFn: () => {
      fetches += 1;
      return {};
    },
    queryKey,
  });
  observer.subscribe(() => null);
  await settle();
  return () => fetches - 1;
};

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

describe("leavesWorkspace", () => {
  test("leaving or deleting the workspace takes the person out of it; nothing else does", () => {
    assert.equal(leavesWorkspace("workspace_leave"), true);
    assert.equal(leavesWorkspace("workspace_delete"), true);
    assert.equal(leavesWorkspace("workspace_rename"), false);
    assert.equal(leavesWorkspace("workspace_members"), false);
    assert.equal(leavesWorkspace("not_a_tool"), false);
  });
});

describe("applyCopilotWrites", () => {
  test("a finished write refreshes what its procedure's mutation would; reads change nothing", async () => {
    const queryClient = createQueryClient();
    const list = await showRead(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "companies" } }),
    );
    const summary = await showRead(queryClient, orpc.workspace.get.queryKey({ input: {} }));
    const schema = await showRead(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "companies" } }),
    );

    await applyCopilotWrites(queryClient, [
      { callId: "list-1", input: { object: "companies" }, toolName: "records_list" },
      { callId: "unknown-1", input: {}, toolName: "not_a_tool" },
    ]);
    assert.deepEqual([list(), summary(), schema()], [0, 0, 0]);

    await applyCopilotWrites(queryClient, [
      {
        callId: "update-1",
        input: { object: "companies", recordId: "7", values: { name: "Acme" } },
        toolName: "records_update",
      },
    ]);
    assert.deepEqual([list(), summary(), schema()], [1, 0, 0]);

    await applyCopilotWrites(queryClient, [
      {
        callId: "field-1",
        input: { label: "Region", object: "companies", type: "text" },
        toolName: "attributes_create",
      },
    ]);
    assert.deepEqual([list(), summary(), schema()], [2, 0, 1]);
  });
});
