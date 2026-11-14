"use client";

import {
  useMutation,
  useMutationState,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { ShieldCheckIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "@repo/ui/components/sonner";

import { agentToolAt } from "@repo/contract/agent-catalog";
import type { Approval } from "@repo/contract/approval/approval-schema";
import { approvalRefInput, approveInput } from "@repo/contract/approval/approval-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { EmptyNote } from "@/components/settings/settings-table";
import { applyAgentCalls } from "@/orpc/agent-calls";
import { orpc } from "@/orpc/client";

import type { Responding } from "./approval-card";
import { ApprovalCard } from "./approval-card";

/** While an approved change runs, so its outcome shows when it lands. */
const POLL_MS = 5000;

/** Otherwise, so a change an agent asks for shows up: nothing pushes it. Never in a hidden tab. */
const WAITING_POLL_MS = 30_000;

const isRunning = (approval: Approval) =>
  approval.status === "approved" && approval.run.state === "running";

type Decision = Exclude<Responding, null>;

/** The decision each approval has on its way, by approval id. */
const useResponding = (): ReadonlyMap<string, Decision> => {
  const allowing = useMutationState({
    filters: { mutationKey: orpc.approvals.approve.mutationKey(), status: "pending" },
    select: (mutation) => approveInput.safeParse(mutation.state.variables),
  }).flatMap((input): [string, Decision][] =>
    input.success ? [[input.data.approval, input.data.always ? "alwaysAllow" : "allowOnce"]] : [],
  );
  const denying = useMutationState({
    filters: { mutationKey: orpc.approvals.reject.mutationKey(), status: "pending" },
    select: (mutation) => approvalRefInput.safeParse(mutation.state.variables),
  }).flatMap((input): [string, Decision][] =>
    input.success ? [[input.data.approval, "deny"]] : [],
  );
  return new Map([...denying, ...allowing]);
};

/**
 * The changes agents asked for that can't be undone: those waiting for an owner or admin first,
 * then the decided, newest first. Allowing one runs it at once, as the agent that asked; always allowing it also lets
 * that agent make the same call from then on without asking.
 */
export const ApprovalsPanel = () => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data } = useSuspenseQuery({
    ...orpc.approvals.list.queryOptions({ input: { workspace } }),
    refetchInterval: (query) =>
      query.state.data?.approvals.some(isRunning) ? POLL_MS : WAITING_POLL_MS,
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
            throw run satisfies never;
          }
        }
        const path = agentToolAt(approval.procedure)?.path;
        if (path) {
          // A failed change may have run partway or met changes made meanwhile, so its reads are
          // stale either way. One that ran and took someone out of the workspace may have taken
          // the viewer: the page, rendered again, says whether they still belong.
          await applyAgentCalls(queryClient, [{ failed: run.state === "failed", path }], () =>
            router.refresh(),
          );
        }
      },
    }),
  );
  const reject = useMutation(
    orpc.approvals.reject.mutationOptions({
      onSuccess: () => {
        toast.success("Denied: it won't run");
      },
    }),
  );
  const responding = useResponding();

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
            onAllowOnce={() => approve.mutate({ always: false, approval: approval.id, workspace })}
            onAlwaysAllow={() => approve.mutate({ always: true, approval: approval.id, workspace })}
            onDeny={() => reject.mutate({ approval: approval.id, workspace })}
          />
        </li>
      ))}
    </ul>
  );
};
