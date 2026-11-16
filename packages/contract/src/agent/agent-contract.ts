import { asyncIteratorObject } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { PeopleAccess } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import {
  agentThreadSchema,
  sendThreadMessageInput,
  startThreadInput,
  threadRefInput,
} from "./agent-schema";
import { threadStreamEventSchema } from "./thread-event-schema";

const REASON =
  "A copilot conversation is the person's own: they start, follow and delete it in the copilot panel. Agents reach dataembed through these tools instead.";

const threads = (kind: "read" | "write"): PeopleAccess =>
  kind === "read"
    ? { callers: "people", kind, reason: REASON }
    : { callers: "people", invalidates: ["agent"], kind, reason: REASON };

const threadOutput = z.object({ thread: agentThreadSchema });

/** `messageId` is the id the thread's events give the message, so its sender knows its echo. */
const sentOutput = threadOutput.extend({ messageId: z.string() });

export const agentContract = {
  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes a copilot conversation for good: it leaves the list at once, and its agent session and history are deleted. Changes the copilot made stay.",
        summary: "Delete a copilot thread",
      }),
      access({
        callers: "people",
        invalidates: ["agent"],
        irreversible: true,
        kind: "write",
        reason: REASON,
      }),
    )
    .input(threadRefInput)
    .output(threadOutput),

  get: workspaceBase
    .meta(openapi({ summary: "Get a copilot thread" }), access(threads("read")))
    .input(threadRefInput)
    .output(threadOutput),

  interrupt: workspaceBase
    .meta(
      openapi({
        description: "Stops what the copilot is doing in the thread; it waits for a message then.",
        summary: "Stop the copilot",
      }),
      access(threads("write")),
    )
    .input(threadRefInput)
    .output(threadOutput),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The person's copilot conversations in the workspace, the most recent first, and why the copilot can't start one here, if it can't.",
        summary: "List copilot threads",
      }),
      access(threads("read")),
    )
    .output(
      z.object({
        threads: z.array(agentThreadSchema),
        unavailable: z.string().nullable(),
      }),
    ),

  sendMessage: workspaceBase
    .meta(
      openapi({
        description:
          "Sends the copilot a message in a thread, with what the person is looking at. While it works, the message steers it.",
        summary: "Message the copilot",
      }),
      access(threads("write")),
    )
    .input(sendThreadMessageInput)
    .output(sentOutput),

  start: workspaceBase
    .meta(
      openapi({
        description:
          "Starts a copilot conversation with its first message: a new agent session acting for the person, with their role, through dataembed's agent tools.",
        summary: "Start a copilot thread",
      }),
      access(threads("write")),
    )
    .input(startThreadInput)
    .output(sentOutput),

  threadEvents: workspaceBase
    .meta(
      openapi({
        description:
          "What a copilot conversation says: its history, then what happens live. A reconnect sends the last event id it got and resumes after it.",
        summary: "Follow a copilot thread",
      }),
      access(threads("read")),
    )
    .input(threadRefInput)
    .output(asyncIteratorObject(threadStreamEventSchema)),
};
