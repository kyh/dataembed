import type { AgentCall } from "@repo/contract/agent-catalog";
import { agentToolNamed } from "@repo/contract/agent-catalog";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";
import type { ProcedurePath } from "@repo/contract/procedure-path";

const counted = new Map<string, Set<string>>();

interface FinishedCalls {
  next: (event: ThreadEvent) => AgentCall | null;
  caughtUp: () => void;
}

/**
 * Follows thread `threadId`'s events for one stream of them. A thread this tab never caught up on
 * counts its history as seen once it has; one it did (the panel closed meanwhile) counts what
 * finished since.
 */
export const followFinishedCalls = (threadId: string) => {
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
  } satisfies FinishedCalls;
};
