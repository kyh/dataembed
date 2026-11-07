import { useEffect } from "react";
import type { EveMessage } from "eve/react";

import { agentToolNamed } from "@repo/contract/agent-catalog";
import type { AgentCall } from "@repo/plugin-sdk/app";
import { useHost } from "@repo/plugin-sdk/app";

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

/** The procedures the calls ran, by the catalog's tool names; a tool it doesn't know is left out. */
export const agentCallsOf = (calls: readonly FinishedCall[]): AgentCall[] =>
  calls.flatMap((call) => {
    const tool = agentToolNamed(call.toolName);
    return tool === undefined ? [] : [{ input: call.input, path: tool.path }];
  });

type FinishedCallTracker = ReturnType<typeof createFinishedCallTracker>;

/**
 * Each thread's tracker, for the tab's life: closing the panel unmounts the conversation, but the
 * turn goes on, and what it finishes meanwhile still has to reach the page.
 */
const trackers = new Map<string, FinishedCallTracker>();

/**
 * The thread's calls that finished since this tab last looked at it. The first look finds the
 * thread's history: its calls count as seen, and change nothing now.
 */
export const callsFinishedSince = (
  threadId: string,
  messages: readonly EveMessage[],
): FinishedCall[] => {
  const tracker = trackers.get(threadId);
  if (tracker !== undefined) {
    return tracker(messages);
  }
  const history = createFinishedCallTracker();
  history(messages);
  trackers.set(threadId, history);
  return [];
};

/**
 * Keeps the page beside the copilot up to date with its writes (`useHost().applyAgentCalls`),
 * those finished while the panel was closed included, once it opens on the thread again.
 */
export const useCopilotWrites = (
  threadId: string,
  messages: readonly EveMessage[],
  loading: boolean,
) => {
  const { applyAgentCalls } = useHost();
  useEffect(() => {
    if (!loading) {
      void applyAgentCalls(agentCallsOf(callsFinishedSince(threadId, messages)));
    }
  }, [applyAgentCalls, loading, messages, threadId]);
};
