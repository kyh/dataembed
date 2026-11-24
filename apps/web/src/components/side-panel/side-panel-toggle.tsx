"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useQuery } from "@tanstack/react-query";
import { PanelRightIcon } from "lucide-react";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { SHORTCUTS } from "@/lib/shortcuts";
import { orpc } from "@/orpc/client";

import { sidePanelOccupantOf } from "./side-panel";
import type { SidePanelState } from "./side-panel-provider";
import { useSidePanel } from "./side-panel-provider";

const SidePanelToggleButton = ({
  sidePanel: { isDesktop, open: docked, openMobile, toggle },
}: {
  sidePanel: SidePanelState;
}) => {
  const workspace = useWorkspaceSlug();
  const open = isDesktop ? docked : openMobile;
  const hydrated = useIsHydrated();
  const hint = useHotkeyLabel(SHORTCUTS.sidePanel.defaultHotkey);

  const layout = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout;

  const occupant = hydrated && layout ? sidePanelOccupantOf(layout) : undefined;

  if (occupant === null) {
    return null;
  }

  const label = occupant ? `${open ? "Close" : "Open"} ${occupant.title}` : "Side panel";

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={open ? "secondary" : "ghost"}
            size="icon-sm"
            aria-pressed={occupant ? open : undefined}
            aria-label={label}
            disabled={!occupant}
            onClick={toggle}
          />
        }
      >
        <PanelRightIcon />
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {occupant ? occupant.title : "Side panel"}
        <Kbd>{hint}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
};

/**
 * The title bar's side-panel button (the top bar's on a phone): opens and closes the panel (also the `sidePanel` shortcut,
 * ⌘J or Ctrl+J). Nothing outside a workspace's shell, which alone has the panel.
 */
export const SidePanelToggle = () => {
  const sidePanel = useSidePanel();

  return sidePanel ? <SidePanelToggleButton sidePanel={sidePanel} /> : null;
};
