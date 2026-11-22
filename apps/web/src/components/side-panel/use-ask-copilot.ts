"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { sidePanelOccupantOf } from "./side-panel";
import { useSidePanel } from "./side-panel-provider";

const COPILOT_DOCK = "copilot/dock";

/**
 * Opens the copilot beside the page on a new thread, `text` in its composer for the person to send.
 * Null where the side panel isn't the copilot's (outside a workspace, the plugin off, another
 * occupant), so a page offers it only where it would work.
 */
export const useAskCopilot = () => {
  const sidePanel = useSidePanel();
  const workspace = useWorkspaceSlug();

  const layout = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout;

  const occupant = layout ? sidePanelOccupantOf(layout) : null;

  return sidePanel && occupant?.id === COPILOT_DOCK ? sidePanel.ask : null;
};
