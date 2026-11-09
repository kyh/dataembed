"use client";

import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ShieldCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { toast } from "@repo/ui/components/sonner";

import { agentCatalog } from "@repo/contract/agent-catalog";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { EmptyNote } from "@/components/settings/settings-table";
import { applyAgentCalls } from "@/orpc/agent-calls";
import { orpc } from "@/orpc/client";

import { ApprovalCard } from "./approval-card";

const toolPathOf = (procedure: string) =>
  agentCatalog().find((tool) => tool.path.join(".") === procedure)?.path;

/**
 * The changes agents asked for that can't be undone, newest first: waiting for an owner or admin,
 * or decided. Approving one runs it at once, as the agent that asked.
 */
export const ApprovalsPanel = () => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data } = useSuspenseQuery(orpc.approvals.list.queryOptions({ input: { workspace } }));
  const approve = useMutation(
    orpc.approvals.approve.mutationOptions({
      onSuccess: async ({ approval }) => {
        if (approval.error === null) {
          toast.success("Approved: the change ran");
        } else {
          toast.error(`Approved, but the change failed: ${approval.error}`);
        }
        const path = toolPathOf(approval.procedure);
        if (path) {
          // A failed change may have run partway or met changes made meanwhile, so its reads are
          // stale either way. One that ran and took someone out of the workspace may have taken
          // the viewer: the page, rendered again, says whether they still belong.
          await applyAgentCalls(queryClient, [{ failed: approval.error !== null, path }], () =>
            router.refresh(),
          );
        }
      },
    }),
  );
  const reject = useMutation(
    orpc.approvals.reject.mutationOptions({
      onSuccess: () => {
        toast.success("Rejected: it won't run");
      },
    }),
  );

  const confirmApprove = (approval: Approval) => {
    alertDialog.open("Approve and run this change?", {
      action: {
        label: "Approve and run",
        onClick: async () => {
          await approve.mutateAsync({ approval: approval.id, workspace });
        },
      },
      description: `${approval.summary}. It runs at once as ${approval.requester.label}, and can't be undone.`,
    });
  };

  const busy = approve.isPending || reject.isPending;
  const { approvals } = data;
  return approvals.length === 0 ? (
    <EmptyNote icon={ShieldCheckIcon}>
      No changes are waiting. When an agent asks for one that can’t be undone, it waits here.
    </EmptyNote>
  ) : (
    <ul className="flex flex-col gap-3">
      {approvals.map((approval) => (
        <li key={approval.id}>
          <ApprovalCard
            approval={approval}
            busy={busy}
            onApprove={() => confirmApprove(approval)}
            onReject={() => reject.mutate({ approval: approval.id, workspace })}
          />
        </li>
      ))}
    </ul>
  );
};
