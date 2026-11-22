"use client";

import { useMutation } from "@tanstack/react-query";

import { accessAt } from "@repo/contract";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { SpecContext, UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { actionProblem, resolveInput } from "@repo/contract/plugin/ui-spec";
import { procedurePathOf } from "@repo/contract/procedure-path";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { procedureUtilsAt } from "@/orpc/client";

import { useSpecContext } from "./use-spec-data";

type ButtonState =
  | { reason: string; status: "blocked" }
  | { confirm: boolean; status: "ready"; variables: JsonObject };

const buttonStateOf = (
  action: UiNodeOf<"button">["action"],
  context: SpecContext | null,
  workspace: string,
) => {
  const problem = actionProblem(action.call, accessAt);

  if (problem !== null) {
    return { reason: problem, status: "blocked" } satisfies ButtonState;
  }

  const input = resolveInput(action.input ?? {}, context);

  if (input === null) {
    return { reason: "It works on a record's page", status: "blocked" } satisfies ButtonState;
  }

  return {
    confirm: accessAt(procedurePathOf(action.call))?.destructive === true,
    status: "ready",
    variables: { ...input, workspace },
  } satisfies ButtonState;
};

/** A `destructive` write asks first, though the activity log can still undo it. */
export const SpecButton = ({ node }: { node: UiNodeOf<"button"> }) => {
  const { slug } = useHost();
  const state = buttonStateOf(node.action, useSpecContext(), slug);
  const write = useMutation(procedureUtilsAt(procedurePathOf(node.action.call)).mutationOptions());

  const press = () => {
    if (state.status !== "ready") {
      return;
    }

    const { variables } = state;

    if (state.confirm) {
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
      disabled={state.status === "blocked"}
      focusableWhenDisabled
      title={state.status === "blocked" ? state.reason : undefined}
      onClick={press}
    >
      {node.label}
    </Button>
  );
};
