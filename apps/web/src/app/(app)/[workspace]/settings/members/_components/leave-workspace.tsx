"use client";

import type { Permit } from "@repo/contract/member/member-schema";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { useMutation } from "@tanstack/react-query";
import { LogOutIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useLeaving } from "#/hooks/use-leaving.ts";
import { orpc } from "#/orpc/client.ts";

/**
 * Leave the workspace, behind a confirm; where the server would refuse, disabled with its reason.
 * Then the app's entry opens: another workspace, or the page that makes one.
 */
export const LeaveWorkspace = ({
  leave,
  workspaceName,
}: {
  leave: Permit;
  workspaceName: string;
}) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();

  const leaveWorkspace = useMutation(
    orpc.workspaces.leave.mutationOptions({
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );

  const leaving = useLeaving(leaveWorkspace);

  const confirmLeave = () =>
    alertDialog.open(`Leave ${workspaceName}?`, {
      action: {
        label: "Leave workspace",
        onClick: async () => {
          await leaveWorkspace.mutateAsync({ workspace });
        },
        variant: "destructive",
      },
      description:
        "You lose access to its records and settings, API keys you made and apps you connected here stop working, and your Just me changes and copilot threads are deleted. Someone will have to invite you to come back.",
    });

  return (
    <section
      aria-labelledby="leave-workspace"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border bg-fill-hover p-4"
    >
      <div className="min-w-0">
        <h3 id="leave-workspace" className="text-title font-[560]">
          Leave workspace
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {leave.allowed ? `Stop being a member of ${workspaceName}.` : leave.reason}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!leave.allowed || leaving}
        loading={leaving}
        onClick={() => {
          confirmLeave();
        }}
      >
        <LogOutIcon />
        Leave workspace
      </Button>
    </section>
  );
};
