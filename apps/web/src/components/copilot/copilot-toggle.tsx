"use client";

import { SparklesIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import { toggleCopilot, useCopilotOpen } from "./copilot-store";

/** The page header's copilot button: opens and closes the dock (also ⌘J). */
export const CopilotToggle = () => {
  const open = useCopilotOpen();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={open ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={open}
            aria-label={open ? "Close copilot" : "Open copilot"}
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
