import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { EveMessage } from "eve/react";

import type { ContractClient } from "@repo/contract";
import { agentToolNamed } from "@repo/contract/agent-catalog";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { orpc } from "@/orpc/react";

/** A namespace of the app's procedures (`records`, `workspace`, …). */
type Namespace = keyof ContractClient;

/**
 * The tools whose success takes the person out of this workspace: the page then opens the app's
 * entry (another of their workspaces, or the page that makes one), as the Settings buttons do.
 */
const WORKSPACE_CHANGES: ReadonlySet<string> = new Set(["workspace_delete", "workspace_leave"]);

/**
 * What a write in each namespace may change, as the namespaces of the reads to refresh: what the
 * app's own mutations of that namespace refresh. (Agents call nothing in `agent`.)
 */
const READS_CHANGED = {
  ai: ["ai", "plugins"],
  apiKeys: ["apiKeys"],
  attributes: ["objects", "records"],
  // Revoking an app revokes the keys it minted.
  connectedApps: ["connectedApps", "apiKeys"],
  dataSources: ["dataSources", "objects", "records", "workspace"],
  objects: ["objects", "records", "dataSources", "workspace"],
  // An action may change records, or start a run.
  plugins: ["plugins", "records", "runs"],
  // The workspace summary counts records and shows their activity.
  records: ["records", "workspace"],
  runs: ["runs"],
  views: ["objects"],
  workspace: ["workspace"],
} satisfies Record<Exclude<Namespace, "agent">, readonly Namespace[]>;

const READS_BY_NAMESPACE = new Map<string, readonly Namespace[]>(Object.entries(READS_CHANGED));

interface FinishedCall {
  callId: string;
  toolName: string;
}

/** The tool calls in `messages` that finished: their output arrived. */
export const finishedCallsIn = (messages: readonly EveMessage[]): FinishedCall[] =>
  messages.flatMap((message) =>
    message.role === "assistant"
      ? message.parts.flatMap((part) =>
          part.type === "dynamic-tool" && part.state === "output-available" && part.partial !== true
            ? [{ callId: part.toolCallId, toolName: part.toolName }]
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

/** The namespaces of the reads a finished call of `toolName` may have changed: none for a read. */
export const readsChangedBy = (toolName: string): readonly Namespace[] => {
  const tool = agentToolNamed(toolName);
  return tool?.access.kind === "write" ? (READS_BY_NAMESPACE.get(tool.path[0]) ?? []) : [];
};

/**
 * Keeps the page beside the copilot up to date with its writes: the copilot calls the app's
 * procedures on the server, so nothing on the page knows of them otherwise. A call that left or
 * deleted the workspace opens the app's entry; any other write refreshes the reads it may have changed
 * (partial-match `key()`s). The calls already done when the conversation finished loading (its
 * history) are skipped: only what the copilot does while it is open counts.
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
    if (fresh.some((call) => WORKSPACE_CHANGES.has(call.toolName))) {
      router.replace(APP_ENTRY_PATH);
      return;
    }
    for (const namespace of new Set(fresh.flatMap((call) => readsChangedBy(call.toolName)))) {
      void queryClient.invalidateQueries({ queryKey: orpc[namespace].key() });
    }
  }, [loading, messages, queryClient, router]);
};
