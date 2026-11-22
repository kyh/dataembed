"use client";

import { PanelRightIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { SHORTCUTS } from "@/lib/shortcuts";
import { orpc } from "@/orpc/client";

import type { Aside } from "./aside-provider";
import { useAside } from "./aside-provider";
import { asideOccupantOf } from "./shell-aside";

const AsideToggleButton = ({
  aside: { isDesktop, open: docked, openMobile, toggle },
}: {
  aside: Aside;
}) => {
  const workspace = useWorkspaceSlug();
  const open = isDesktop ? docked : openMobile;
  const hydrated = useIsHydrated();
  const hint = useHotkeyLabel(SHORTCUTS.sidePanel.defaultHotkey);

  const layout = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout;

  const occupant = hydrated && layout ? asideOccupantOf(layout) : undefined;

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
 * The page header's side-panel button: opens and closes the panel (also the `sidePanel` shortcut,
 * ⌘J or Ctrl+J). Nothing outside a workspace's shell, which alone has the panel.
 */
export const AsideToggle = () => {
  const aside = useAside();

  return aside ? <AsideToggleButton aside={aside} /> : null;
};
