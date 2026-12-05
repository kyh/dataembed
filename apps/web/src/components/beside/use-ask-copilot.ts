"use client";

import { besideOccupantOf, SHELL } from "#/components/app/shell-layout.ts";
import { useLayout } from "#/components/layout/layout-editor.tsx";

import { useBeside } from "./beside-provider.tsx";

const COPILOT_DOCK = "copilot/dock";

/**
 * Opens the copilot beside the page on a new thread, `text` in its composer for the person to send.
 * Null where the side panel isn't the copilot's (outside a workspace, the plugin off, another
 * occupant), so a page offers it only where it would work.
 */
export const useAskCopilot = () => {
  const beside = useBeside();
  const occupant = besideOccupantOf(useLayout(SHELL));

  return beside && occupant?.id === COPILOT_DOCK ? beside.ask : null;
};
