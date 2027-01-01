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
      className="flex min-h-14 items-center max-sm:flex-wrap justify-between gap-3 raised px-4 py-2.5"
    >
      <div className="min-w-0 flex-1 max-sm:basis-60">
        <h3 id="leave-workspace" className="text-(length:--ui-text) font-medium">
          Leave workspace
        </h3>
        <p className="mt-0.5 text-xs text-subtle-foreground">
          {leave.allowed ? `Stop being a member of ${workspaceName}.` : leave.reason}
        </p>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={!leave.allowed || leaving}
        loading={leaving}
        onClick={() => {
          confirmLeave();
        }}
      >
        <LogOutIcon data-icon="inline-start" />
        Leave workspace
      </Button>
    </section>
  );
};
