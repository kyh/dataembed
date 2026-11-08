"use client";

import { XIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import { CopilotWelcome } from "./copilot-welcome";

/**
 * The copilot's dock, the side panel's section: a header that closes it, then the conversation.
 * Closing it closes the side panel (its slot's context).
 */
export const CopilotDock = ({ context }: PanelProps<"shell.aside">) => (
  <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
    <header className="flex h-12 shrink-0 items-center gap-1 border-b px-2">
      <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-medium">Copilot</h2>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close copilot"
              onClick={() => context.close()}
            />
          }
        >
          <XIcon />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          Close copilot
          <Kbd>⌘J</Kbd>
        </TooltipContent>
      </Tooltip>
    </header>
    <CopilotWelcome />
  </div>
);
