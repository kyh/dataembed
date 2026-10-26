"use client";

import { LogOutIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import { useLeaveWorkspace } from "./use-team-mutations";

/**
 * Leave the workspace, behind a confirm. The last owner can't: someone else must be made an owner
 * first (or the workspace deleted), so the button is disabled and says why.
 */
export const LeaveWorkspace = ({
  canLeave,
  organizationId,
  workspaceName,
}: {
  canLeave: boolean;
  organizationId: string;
  workspaceName: string;
}) => {
  const leave = useLeaveWorkspace(organizationId);
  // Stays busy after success: the page is being replaced.
  const leaving = leave.isPending || leave.isSuccess;

  const confirmLeave = () =>
    alertDialog.open(`Leave ${workspaceName}?`, {
      action: {
        label: "Leave workspace",
        onClick: async () => {
          try {
            await leave.mutateAsync();
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Couldn't leave the workspace.");
          }
        },
      },
      cancel: { label: "Cancel" },
      description:
        "You lose access to its records and settings, and API keys you made here stop working. Someone will have to invite you to come back.",
    });

  return (
    <section
      aria-labelledby="leave-workspace"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
    >
      <div className="min-w-0">
        <h3 id="leave-workspace" className="font-medium">
          Leave workspace
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {canLeave
            ? `Stop being a member of ${workspaceName}.`
            : "You're its only owner. Make someone else an owner before you leave, or delete the workspace in General."}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!canLeave || leaving}
        loading={leaving}
        onClick={confirmLeave}
      >
        <LogOutIcon />
        Leave workspace
      </Button>
    </section>
  );
};
