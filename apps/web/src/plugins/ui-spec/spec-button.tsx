"use client";

import { useMutation, useQuery } from "@tanstack/react-query";

import type { ContractPath } from "@repo/contract";
import { accessAt } from "@repo/contract";
import type { ProcedurePath } from "@repo/contract/agent-catalog";
import { procedurePathOf } from "@repo/contract/plugin/frame-bridge";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { actionProblem, resolveInput } from "@repo/contract/plugin/ui-spec";
import { mayCall } from "@repo/contract/procedure-access";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { orpc, procedureUtilsAt } from "@/orpc/client";

import { useSpecScope } from "./use-spec-data";

const isContractPath = (path: ProcedurePath): path is ContractPath => accessAt(path) !== undefined;

const roleOf = (summary: WorkspaceSummary) => summary.workspace.role;

/** Why the viewer can't press it now; null when they can. */
const useBlocked = (call: string, path: ProcedurePath, ready: boolean): string | null => {
  const { slug } = useHost();
  const role = useQuery({
    ...orpc.workspace.get.queryOptions({ input: { workspace: slug } }),
    select: roleOf,
  }).data;
  const problem = actionProblem(call, accessAt);
  if (problem !== null) {
    return problem;
  }
  if (!ready) {
    return "It works on a record's page";
  }
  if (role === undefined) {
    return "Checking what your role may do";
  }
  return isContractPath(path) && mayCall(path, role) ? null : "Your role can't do this";
};

/** A `destructive` write asks first, though the activity log can still undo it. */
export const SpecButton = ({ node }: { node: UiNodeOf<"button"> }) => {
  const { slug } = useHost();
  const { context } = useSpecScope();
  const path = procedurePathOf(node.action.call);
  const input = resolveInput(node.action.input ?? {}, context);
  const blocked = useBlocked(node.action.call, path, input !== null);
  const write = useMutation(procedureUtilsAt(path).mutationOptions());
  const press = () => {
    if (input === null || blocked !== null) {
      return;
    }
    const variables = { ...input, workspace: slug };
    if (accessAt(path)?.destructive) {
      alertDialog.open(`${node.label}?`, {
        action: {
          label: node.label,
          onClick: async () => {
            await write.mutateAsync(variables);
          },
          variant: "destructive",
        },
        description: "It may overwrite what's stored. Undo it from the activity log.",
      });
    } else {
      write.mutate(variables);
    }
  };
  return (
    <Button
      variant={node.variant ?? "default"}
      size="sm"
      loading={write.isPending}
      disabled={blocked !== null}
      focusableWhenDisabled
      title={blocked ?? undefined}
      onClick={press}
    >
      {node.label}
    </Button>
  );
};
