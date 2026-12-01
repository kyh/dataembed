"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useQuery } from "@tanstack/react-query";
import { PanelRightIcon } from "lucide-react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { orpc } from "#/orpc/client.ts";

import type { BesideState } from "./beside-provider.tsx";
import { useBeside } from "./beside-provider.tsx";
import { besideOccupantOf } from "./beside.tsx";

const BesideToggleButton = ({
  beside: { isDesktop, open: docked, openMobile, toggle },
}: {
  beside: BesideState;
}) => {
  const workspace = useWorkspaceSlug();
  const open = isDesktop ? docked : openMobile;
  const hydrated = useIsHydrated();
  const hint = useHotkeyLabel(SHORTCUTS.beside.defaultHotkey);

  const layout = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout;

  const occupant = hydrated && layout ? besideOccupantOf(layout) : undefined;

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
 * The title bar's beside button (the top bar's on a phone): opens and closes the panel (also the `beside` shortcut,
 * ⌘J or Ctrl+J). Nothing outside a workspace's shell, which alone has the panel.
 */
export const BesideToggle = () => {
  const beside = useBeside();

  return beside ? <BesideToggleButton beside={beside} /> : null;
};
