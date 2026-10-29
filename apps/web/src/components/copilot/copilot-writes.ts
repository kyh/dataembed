import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import type { EveMessage } from "eve/react";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { applyToolCallEffects, effectsOf } from "@/orpc/mutation-effects";

interface FinishedCall {
  callId: string;
  /** What the tool was called with, as the model wrote it. */
  input: unknown;
  toolName: string;
}

/** The tool calls in `messages` that finished: their output arrived. */
export const finishedCallsIn = (messages: readonly EveMessage[]): FinishedCall[] =>
  messages.flatMap((message) =>
    message.role === "assistant"
      ? message.parts.flatMap((part) =>
          part.type === "dynamic-tool" && part.state === "output-available" && part.partial !== true
            ? [{ callId: part.toolCallId, input: part.input, toolName: part.toolName }]
            : [],
        )
      : [],
  );

/**
 * Follows a conversation's finished tool calls from render to render, returning each call once:
 * the first time it is seen finished. eve hands back the messages it didn't change as the same
 * objects, and those aren't read again — so a streamed chunk costs a look at the message it
 * changed, not the whole thread.
 */
export const createFinishedCallTracker = () => {
  const read = new WeakSet<EveMessage>();
  const seen = new Set<string>();
  return (messages: readonly EveMessage[]): FinishedCall[] => {
    const changed = messages.filter((message) => !read.has(message));
    for (const message of changed) {
      read.add(message);
    }
    const fresh = finishedCallsIn(changed).filter((call) => !seen.has(call.callId));
    for (const call of fresh) {
      seen.add(call.callId);
    }
    return fresh;
  };
};

/** Whether a finished call of `toolName` took the person out of the workspace (left or deleted it). */
export const leavesWorkspace = (toolName: string): boolean => {
  const tool = agentToolNamed(toolName);
  return tool !== undefined && effectsOf(tool.path.join("."))?.leavesWorkspace === true;
};

/**
 * Applies the effects of the copilot's finished calls to the page's reads, the way the app's own
 * mutations of the same procedures do (`mutation-effects.ts`). A read, or a tool the catalog
 * doesn't know, changes nothing.
 */
export const applyCopilotWrites = async (
  queryClient: QueryClient,
  calls: readonly FinishedCall[],
) => {
  await Promise.all(
    calls.flatMap((call) => {
      const tool = agentToolNamed(call.toolName);
      return tool === undefined
        ? []
        : [applyToolCallEffects(queryClient, { input: call.input, path: tool.path })];
    }),
  );
};

/**
 * Keeps the page beside the copilot up to date with its writes: the copilot calls the app's
 * procedures on the server, so nothing on the page knows of them otherwise. Each finished write
 * applies its procedure's effects; one that left or deleted the workspace opens the app's entry.
 * The calls already done when the conversation finished loading (its history) are skipped: only
 * what the copilot does while it is open counts.
 */
export const useCopilotWrites = (messages: readonly EveMessage[], loading: boolean) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const tracker = useRef<ReturnType<typeof createFinishedCallTracker> | null>(null);
  useEffect(() => {
    if (loading) {
      return;
    }
    if (tracker.current === null) {
      // The history: its calls count as seen, and change nothing now.
      tracker.current = createFinishedCallTracker();
      tracker.current(messages);
      return;
    }
    const fresh = tracker.current(messages);
    if (fresh.some((call) => leavesWorkspace(call.toolName))) {
      router.replace(APP_ENTRY_PATH);
      return;
    }
    void applyCopilotWrites(queryClient, fresh);
  }, [loading, messages, queryClient, router]);
};
