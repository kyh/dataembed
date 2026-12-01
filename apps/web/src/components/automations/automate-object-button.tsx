"use client";

import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { AutomationDialog } from "./automation-dialog.tsx";

/** On an object's page: a new automation that watches its records. */
export const AutomateObjectButton = ({ object }: { object: string }) => {
  const mayCreate = useMayCall(["automations", "create"]);
  const [open, setOpen] = useState(false);

  if (!mayCreate) {
    return null;
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setOpen(true);
              }}
            />
          }
          aria-label="Automate these records"
        >
          <WorkflowIcon />
        </TooltipTrigger>
        <TooltipContent>Automate: run the agent when these records change</TooltipContent>
      </Tooltip>
      {open ? <AutomationDialog presetObject={object} open onOpenChange={setOpen} /> : null}
    </>
  );
};
