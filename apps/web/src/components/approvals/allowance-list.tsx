"use client";

import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useWorkspaceRole } from "@repo/plugin-sdk/app";

import { roleReaches } from "@repo/contract/access";
import { agentToolAt } from "@repo/contract/agent-catalog";
import type { Allowance, AllowanceAgent } from "@repo/contract/approval/approval-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

const toolTitle = (procedure: string) => agentToolAt(procedure)?.summary ?? procedure;

type ListedKind = "api_key" | "oauth";

/** The key's or the app's id; null for a thread's or a job's, which no list shows. */
const listedIdOf = (agent: AllowanceAgent, kind: ListedKind) => {
  switch (agent.kind) {
    case "agent": {
      return null;
    }
    case "api_key": {
      return kind === agent.kind ? agent.keyId : null;
    }
    case "oauth": {
      return kind === agent.kind ? agent.appId : null;
    }
    default: {
      throw agent satisfies never;
    }
  }
};

/** By the key's or the app's id: what each is always allowed. */
export const useAllowancesOf = (kind: ListedKind): ReadonlyMap<string, Allowance[]> => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(
    orpc.approvals.allowances.queryOptions({ input: { workspace } }),
  );
  const byAgent = new Map<string, Allowance[]>();
  for (const allowance of data.allowances) {
    const id = listedIdOf(allowance.agent, kind);
    if (id !== null) {
      byAgent.set(id, [...(byAgent.get(id) ?? []), allowance]);
    }
  }
  return byAgent;
};

/** The tools an owner or admin always allowed one key or app; they revoke each in one click. */
export const AllowanceList = ({
  agentName,
  allowances,
}: {
  agentName: string;
  allowances: readonly Allowance[];
}) => {
  const workspace = useWorkspaceSlug();
  const mayRevoke = roleReaches(useWorkspaceRole(), "admin");
  const revoke = useMutation(
    orpc.approvals.revokeAllowance.mutationOptions({
      onSuccess: ({ allowance }) => {
        toast.success(`${agentName} asks again before “${toolTitle(allowance.procedure)}”`);
      },
    }),
  );
  if (allowances.length === 0) {
    return null;
  }
  return (
    <ul className="flex flex-col gap-0.5" aria-label={`Always allowed for ${agentName}`}>
      {allowances.map((allowance) => {
        const title = toolTitle(allowance.procedure);
        return (
          <li
            key={allowance.id}
            className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
          >
            <span>Always allowed: {title}</span>
            {mayRevoke ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                loading={revoke.isPending && revoke.variables.allowance === allowance.id}
                onClick={() => revoke.mutate({ allowance: allowance.id, workspace })}
              >
                Revoke<span className="sr-only"> always allowing {title}</span>
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};
