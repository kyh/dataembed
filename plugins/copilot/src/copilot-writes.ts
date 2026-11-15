import type { AgentCall } from "@repo/contract/agent-catalog";
import { agentToolNamed } from "@repo/contract/agent-catalog";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import type { ProcedurePath } from "@repo/contract/procedure-path";

/**
 * The agent calls the app's procedures on the server, so nothing on the page knows of its writes but
 * these events. A failed call counts too, as a failed mutation does: a refusal can mean the page's
 * reads are out of date. So does a stopped one, which may have written before its turn stopped. A
 * held call ran nothing: its approval counts it once it runs (`thread-items.tsx`). A call counts once
 * per tab, and only when it finished since the tab first looked: the history a first look replays
 * changed nothing now.
 */

const counted = new Map<string, Set<string>>();

export interface FinishedCalls {
  next: (event: ThreadEvent) => AgentCall | null;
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
      if (event.kind !== "toolResult" || event.outcome === "held") {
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
      return { failed: event.outcome !== "done", path };
    },
  };
};
