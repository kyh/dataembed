"use client";

import { SparklesIcon } from "lucide-react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import { toggleCopilot, useCopilotOpen } from "./copilot-store";

/** The page header's copilot button: opens and closes the dock (also ⌘J). */
export const CopilotToggle = () => {
  const open = useCopilotOpen();
  const hydrated = useIsHydrated();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={open ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={open}
            aria-label={open ? "Close copilot" : "Open copilot"}
            // Server-rendered before its click handler exists: inert until the page hydrates,
            // so a click is never lost.
            disabled={!hydrated}
            onClick={toggleCopilot}
          />
        }
      >
        <SparklesIcon />
        <span className="hidden sm:inline">Copilot</span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {open ? "Close copilot" : "Ask the copilot"}
        <Kbd>⌘J</Kbd>
      </TooltipContent>
    </Tooltip>
  );
};
