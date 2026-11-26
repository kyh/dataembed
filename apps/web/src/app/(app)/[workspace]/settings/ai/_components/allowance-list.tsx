"use client";

import { roleReaches } from "@repo/contract/access";
import { agentToolAt } from "@repo/contract/agent-catalog";
import type { Allowance, AllowanceAgent } from "@repo/contract/allowance/allowance-schema";
import { useWorkspaceRole } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";

import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

const toolTitle = (procedure: string) => agentToolAt(procedure)?.summary ?? procedure;

type ListedKind = "api_key" | "connected_app";

const listedIdOf = (agent: AllowanceAgent, kind: ListedKind) => {
  switch (agent.kind) {
    case "agent_session": {
      return null;
    }

    case "api_key": {
      return kind === agent.kind ? agent.apiKeyId : null;
    }

    case "connected_app": {
      return kind === agent.kind ? agent.connectedAppId : null;
    }

    default: {
      const exhaustive: never = agent;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** By the key's or the app's id: what each is always allowed. */
export const useAllowancesOf = (kind: ListedKind) => {
  const workspace = useWorkspaceSlug();

  const { data } = useSuspenseQuery(orpc.allowances.list.queryOptions({ input: { workspace } }));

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
    orpc.allowances.revoke.mutationOptions({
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
                loading={revoke.isPending && revoke.variables.allowanceId === allowance.id}
                onClick={() => {
                  revoke.mutate({ allowanceId: allowance.id, workspace });
                }}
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
