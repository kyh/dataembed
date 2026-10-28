import { useEffect, useRef } from "react";
import type { EveMessage } from "eve/react";

import { expectWorkspaceChange } from "@/orpc/react";

/**
 * The tools whose success moves the person out of this workspace: the session then acts in
 * another of theirs (or a new personal one), so the tab goes home, as the Settings buttons do.
 */
const WORKSPACE_CHANGES: ReadonlySet<string> = new Set(["workspace_delete", "workspace_leave"]);

/** The calls in `messages` that left or deleted the workspace and finished doing it. */
export const workspaceChangesIn = (messages: readonly EveMessage[]): string[] =>
  messages.flatMap((message) =>
    message.role === "assistant"
      ? message.parts.flatMap((part) =>
          part.type === "dynamic-tool" &&
          WORKSPACE_CHANGES.has(part.toolName) &&
          part.state === "output-available" &&
          part.partial !== true
            ? [part.toolCallId]
            : [],
        )
      : [],
  );

/**
 * Opens /home once the copilot leaves or deletes the workspace in this conversation. The calls
 * already done when the conversation finished loading (its history) are skipped: only a change
 * made while it is open moves the tab.
 */
export const useWorkspaceChangeFromCopilot = (
  messages: readonly EveMessage[],
  loading: boolean,
) => {
  const seen = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (loading) {
      return;
    }
    const done = workspaceChangesIn(messages);
    if (seen.current === null) {
      seen.current = new Set(done);
      return;
    }
    const known = seen.current;
    if (done.some((callId) => !known.has(callId))) {
      seen.current = new Set(done);
      expectWorkspaceChange();
      window.location.assign("/home");
    }
  }, [loading, messages]);
};
