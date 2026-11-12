"use client";

import { PanelRightIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useShortcutHint } from "@/hooks/use-mod-shortcut";
import { orpc } from "@/orpc/client";

import { asideOccupantOf } from "./shell-aside";
import { toggleAside, useAsideOpen } from "./shell-aside-store";

/**
 * The page header's side-panel button: opens and closes the panel (also the `sidePanel` shortcut,
 * ⌘J or Ctrl+J). It sits outside the shell layout's hydration scope, so it reads the layout
 * without suspending: on the server and until hydrated it is a disabled button with a fixed icon
 * (the server and the first client render match), inert so a click before its handler exists is
 * never lost; once the layout is known its tooltip names the occupant and the shortcut as the
 * device spells it, and with no occupant it renders nothing.
 */
export const AsideToggle = () => {
  const workspace = useWorkspaceSlug();
  const open = useAsideOpen();
  const hydrated = useIsHydrated();
  const hint = useShortcutHint("sidePanel");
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
            variant={open && occupant ? "secondary" : "ghost"}
            size="icon-sm"
            aria-pressed={occupant ? open : undefined}
            aria-label={label}
            disabled={!occupant}
            onClick={toggleAside}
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
