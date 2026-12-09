import type { AgentCall } from "@repo/contract/agent-catalog";
import { agentToolNamed } from "@repo/contract/agent-catalog";
import type { ScreenShow } from "@repo/contract/agent/screen-show";
import {
  SCREEN_SHOW_TOOL,
  screenShowInputSchema,
  screenShowOf,
} from "@repo/contract/agent/screen-show";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";

const counted = new Map<string, Set<string>>();

type FinishedCall = { call: AgentCall; kind: "call" } | { kind: "screen"; show: ScreenShow };

interface FinishedCalls {
  next: (event: ThreadEvent) => FinishedCall | null;
  caughtUp: () => void;
}

const toolUseOf = (event: Extract<ThreadEvent, { kind: "toolUse" }>) => {
  if (event.runner === "dataembed") {
    const tool = agentToolNamed(event.name);

    return tool ? ({ kind: "call", path: tool.path } as const) : null;
  }

  const input =
    event.name === SCREEN_SHOW_TOOL ? screenShowInputSchema.safeParse(event.input) : null;

  const read = input?.success === true ? screenShowOf(input.data) : null;

  return read?.ok === true ? ({ kind: "screen", show: read.show } as const) : null;
};

/**
 * Follows thread `threadId`'s events for one stream of them. A thread this tab never caught up on
 * counts its history as seen once it has; one it did (the panel closed meanwhile) counts what
 * finished since.
 */
export const followFinishedCalls = (threadId: string) => {
  let seen = counted.get(threadId);
  const replayed = new Set<string>();
  const tools = new Map<string, NonNullable<ReturnType<typeof toolUseOf>>>();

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
      if (event.kind === "toolUse") {
        const used = toolUseOf(event);

        if (used !== null) {
          tools.set(event.id, used);
        }

        return null;
      }

      if (event.kind !== "toolResult" || event.outcome === "held") {
        return null;
      }

      const used = tools.get(event.toolUseId);

      if (used === undefined || seen?.has(event.toolUseId) === true) {
        return null;
      }

      if (seen === undefined) {
        replayed.add(event.toolUseId);

        return null;
      }

      seen.add(event.toolUseId);

      if (used.kind === "screen") {
        return event.outcome === "done" ? { kind: "screen", show: used.show } : null;
      }

      return { call: { failed: event.outcome !== "done", path: used.path }, kind: "call" };
    },
  } satisfies FinishedCalls;
};
