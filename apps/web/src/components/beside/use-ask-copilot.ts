"use client";

import { useQuery } from "@tanstack/react-query";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import { useBeside } from "./beside-provider.tsx";
import { besideOccupantOf } from "./beside.tsx";

const COPILOT_DOCK = "copilot/dock";

/**
 * Opens the copilot beside the page on a new thread, `text` in its composer for the person to send.
 * Null where the side panel isn't the copilot's (outside a workspace, the plugin off, another
 * occupant), so a page offers it only where it would work.
 */
export const useAskCopilot = () => {
  const beside = useBeside();
  const workspace = useWorkspaceSlug();

  const layout = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout;

  const occupant = layout ? besideOccupantOf(layout) : null;

  return beside && occupant?.id === COPILOT_DOCK ? beside.ask : null;
};
