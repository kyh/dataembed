import { asyncIteratorObject } from "@orpc/contract";
import { z } from "zod";

import type { PeopleAccess } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import { threadStreamEventSchema } from "./thread-event-schema.ts";
import {
  sendThreadMessageInput,
  startThreadInput,
  threadRefInput,
  threadSchema,
} from "./thread-schema.ts";

const REASON =
  "A copilot conversation is the person's own: they start, follow and delete it in the copilot panel. Agents reach dataembed through these tools instead.";

const threadAccess = (kind: "read" | "write") =>
  (kind === "read"
    ? { callers: "people", kind, reason: REASON, visitors: true }
    : {
        callers: "people",
        invalidates: ["threads"],
        kind,
        reason: REASON,
        visitors: true,
      }) satisfies PeopleAccess;

const threadOutput = z.object({ thread: threadSchema });

const sentOutput = threadOutput.extend({ messageId: z.string() });

export const threadContract = {
  delete: workspaceProcedure({
    summary: "Delete a copilot thread",
    description:
      "Deletes a copilot conversation for good: it leaves the list at once, and its agent session and history are deleted. Changes the copilot made stay.",
    access: {
      callers: "people",
      invalidates: ["threads"],
      irreversible: true,
      kind: "write",
      reason: REASON,
      visitors: true,
    },
  })
    .input(threadRefInput)
    .output(threadOutput),

  events: workspaceProcedure({
    summary: "Follow a copilot thread",
    description:
      "What a copilot conversation says: its history, then what happens live. A reconnect sends the last event id it got and resumes after it.",
    access: threadAccess("read"),
  })
    .input(threadRefInput)
    .output(asyncIteratorObject(threadStreamEventSchema)),

  get: workspaceProcedure({ summary: "Get a copilot thread", access: threadAccess("read") })
    .input(threadRefInput)
    .output(threadOutput),

  interrupt: workspaceProcedure({
    summary: "Stop the copilot",
    description: "Stops what the copilot is doing in the thread; it waits for a message then.",
    access: threadAccess("write"),
  })
    .input(threadRefInput)
    .output(threadOutput),

  list: workspaceProcedure({
    summary: "List copilot threads",
    description:
      "The person's copilot conversations in the workspace, the most recent first, and why the copilot can't start one here, if it can't.",
    access: threadAccess("read"),
  }).output(
    z.object({
      threads: z.array(threadSchema),
      unavailable: z.string().nullable(),
    }),
  ),

  sendMessage: workspaceProcedure({
    summary: "Message the copilot",
    description:
      "Sends the copilot a message in a thread, with what the person is looking at. While it works, the message steers it.",
    access: threadAccess("write"),
  })
    .input(sendThreadMessageInput)
    .output(sentOutput),

  start: workspaceProcedure({
    summary: "Start a copilot thread",
    description:
      "Starts a copilot conversation with its first message: a new agent session acting for the person, with their role, through dataembed's agent tools.",
    access: threadAccess("write"),
  })
    .input(startThreadInput)
    .output(sentOutput),
};
