"use client";

import { barOccupantOf, SHELL } from "#/components/app/shell-layout.ts";
import { useLayout } from "#/components/layout/layout-editor.tsx";

import { useChatBar } from "./chat-bar-provider.tsx";

const COPILOT_DOCK = "copilot/dock";

/**
 * Opens the chat bar on a new thread, `text` in its box for the person to send.
 * Null where the bar isn't the copilot's (outside a workspace, the plugin off, another
 * occupant), so a page offers it only where it would work.
 */
export const useAskCopilot = () => {
  const bar = useChatBar();
  const occupant = barOccupantOf(useLayout(SHELL));

  return bar && occupant?.id === COPILOT_DOCK ? bar.ask : null;
};
