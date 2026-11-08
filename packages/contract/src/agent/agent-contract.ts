import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { PeopleAccess } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import {
  agentThreadSchema,
  confirmThreadToolInput,
  sendThreadMessageInput,
  startThreadInput,
  threadRefInput,
} from "./agent-schema";

const REASON =
  "A copilot conversation is the person's own: they start, follow and delete it in the copilot panel. Agents reach dataembed through these tools instead.";

/** The person's own threads; a write changes what they list. */
const threads = (kind: "read" | "write"): PeopleAccess =>
  kind === "read"
    ? { callers: "people", idempotent: true, kind, reason: REASON }
    : { callers: "people", invalidates: ["agent"], kind, reason: REASON };

const threadOutput = z.object({ thread: agentThreadSchema });

/**
 * Copilot threads (`./agent-schema`), each an agent session acting for the person who started it.
 * What a thread says streams from the relay (`./thread-event-schema`), not from here.
 */
export const agentContract = {
  confirmTool: workspaceBase
    .meta(
      openapi({
        description:
          "Allows or denies a step the copilot paused on for the person's go-ahead (a sandbox or web tool its policy asks about).",
        summary: "Answer a copilot step",
      }),
      access(threads("write")),
    )
    .input(confirmThreadToolInput)
    .output(threadOutput),

  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes a copilot conversation for good: it leaves the list at once, and its agent session, history and credentials are deleted on the platform. Changes the copilot made stay.",
        summary: "Delete a copilot thread",
      }),
      access({
        callers: "people",
        destructive: true,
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
        /** Why no conversation can start on this deployment; null when one can. */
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
    .output(threadOutput),

  start: workspaceBase
    .meta(
      openapi({
        description:
          "Starts a copilot conversation with its first message: a new agent session acting for the person, with their role, through dataembed's MCP tools.",
        summary: "Start a copilot thread",
      }),
      access(threads("write")),
    )
    .input(startThreadInput)
    .output(threadOutput),
};
