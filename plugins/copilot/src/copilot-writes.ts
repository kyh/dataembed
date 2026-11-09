import type { AgentCall, ProcedurePath } from "@repo/contract/agent-catalog";
import { agentToolNamed } from "@repo/contract/agent-catalog";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";

/**
 * Which of a thread's events finish a dataembed tool call that may have changed what the page
 * beside the copilot shows: the agent calls the app's procedures over MCP, so nothing on the page
 * knows of them otherwise (`useHost().applyAgentCalls` invalidates what each declares). A failed
 * call counts too, marked failed, as a failed mutation does: a refusal can mean the page's reads
 * are out of date, though only a call that ran can have left the workspace. A call counts once
 * per tab, and only when it finished since the tab first looked at the thread: the history a first
 * look replays changed nothing now.
 */

/** Each thread's finished calls this tab has counted, for the tab's life. */
const counted = new Map<string, Set<string>>();

export interface FinishedCalls {
  /** The call `event` finishes, when it is one not counted before; else null. */
  next: (event: ThreadEvent) => AgentCall | null;
  /** The history is in: what finishes from now on, or after a reconnect, counts. */
  caughtUp: () => void;
}

/**
 * Follows thread `threadId`'s events for one stream of them. A thread this tab never caught up on
 * counts its history as seen once it has; one it did (the panel closed meanwhile) counts what
 * finished since.
 */
export const followFinishedCalls = (threadId: string): FinishedCalls => {
  let seen = counted.get(threadId);
  const replayed = new Set<string>();
  const tools = new Map<string, ProcedurePath>();
  return {
    caughtUp: () => {
      if (seen === undefined) {
        seen = counted.get(threadId) ?? new Set();
        counted.set(threadId, seen);
      }
      for (const id of replayed) {
        seen.add(id);
      }
      replayed.clear();
    },
    next: (event) => {
      if (event.kind === "toolUse" && event.runner === "dataembed") {
        const tool = agentToolNamed(event.name);
        if (tool) {
          tools.set(event.id, tool.path);
        }
        return null;
      }
      if (event.kind !== "toolResult") {
        return null;
      }
      const path = tools.get(event.toolUseId);
      if (path === undefined || seen?.has(event.toolUseId) === true) {
        return null;
      }
      if (seen === undefined) {
        replayed.add(event.toolUseId);
        return null;
      }
      seen.add(event.toolUseId);
      return { failed: event.isError, path };
    },
  };
};
