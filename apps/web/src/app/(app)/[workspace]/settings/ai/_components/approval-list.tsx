"use client";

import { agentToolAt } from "@repo/contract/agent-catalog";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { hasRun } from "@repo/contract/approval/approval-schema";
import { useApprovalDecisions } from "@repo/plugin-sdk/app";
import { toast } from "@repo/ui/lib/toast";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ShieldCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { EmptyNote } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

import { ApprovalCard } from "./approval-card.tsx";
import { applyApprovedCall } from "./approved-call.ts";

const POLL_MS = 5000;

const WAITING_POLL_MS = 30_000;

const isRunning = (approval: Approval) => hasRun(approval) && approval.run.state === "running";

/**
 * The changes agents asked for that can't be undone: those waiting for an owner or admin first,
 * then the decided, newest first. Allowing one runs it at once, as the agent that asked; always
 * allowing it also lets that agent make the same call from then on without asking.
 */
export const ApprovalList = () => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const router = useRouter();

  const { data } = useSuspenseQuery({
    ...orpc.approvals.list.queryOptions({ input: { workspace } }),
    refetchInterval: (query) =>
      query.state.data?.approvals.some(isRunning) === true ? POLL_MS : WAITING_POLL_MS,
  });

  const approve = useMutation(
    orpc.approvals.approve.mutationOptions({
      onSuccess: async ({ approval }, { always }) => {
        const { run } = approval;

        switch (run.state) {
          case "succeeded": {
            toast.success(
              `${always === true ? "Always allowed" : "Allowed"}: ${run.outcome ?? "the change ran"}`,
            );
            break;
          }

          case "failed": {
            toast.error(`Allowed, but the change failed: ${run.error}`);
            break;
          }

          default: {
            const exhaustive: never = run;
            throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
          }
        }

        const path = agentToolAt(approval.procedure)?.path;

        if (path) {
          await applyApprovedCall(queryClient, { failed: run.state === "failed", path }, router);
        }
      },
    }),
  );

  const reject = useMutation(
    orpc.approvals.reject.mutationOptions({
      onSuccess: () => {
        toast.success("Denied: it won’t run");
      },
    }),
  );

  const responding = useApprovalDecisions();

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
            responding={responding.get(approval.id) ?? null}
            onAllowOnce={() => {
              approve.mutate({ always: false, approvalId: approval.id, workspace });
            }}
            onAlwaysAllow={() => {
              approve.mutate({ always: true, approvalId: approval.id, workspace });
            }}
            onDeny={() => {
              reject.mutate({ approvalId: approval.id, workspace });
            }}
          />
        </li>
      ))}
    </ul>
  );
};
