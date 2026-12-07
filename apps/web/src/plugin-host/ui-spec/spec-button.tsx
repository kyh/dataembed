"use client";

import { accessAt } from "@repo/contract";
import type {
  InputRef,
  SpecContext,
  SpecFilterScope,
  SpecParams,
  UiNodeOf,
} from "@repo/contract/plugin/ui-spec";
import { actionProblem, resolveInputOrMissing } from "@repo/contract/plugin/ui-spec";
import { procedurePathOf } from "@repo/contract/procedure-path";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { useMutation } from "@tanstack/react-query";

import { procedureUtilsAt } from "#/orpc/client.ts";

import {
  unresolvedReason,
  useSpecContext,
  useSpecFilters,
  useSpecParams,
} from "./use-spec-data.ts";

type ButtonState =
  | { reason: string; status: "blocked" }
  | { confirm: boolean; status: "ready"; variables: JsonObject };

const buttonStateOf = (
  action: UiNodeOf<"button">["action"],
  context: SpecContext | null,
  params: SpecParams,
  filters: SpecFilterScope,
  workspace: string,
) => {
  const problem = actionProblem(action.call, accessAt);

  if (problem !== null) {
    return { reason: problem, status: "blocked" } satisfies ButtonState;
  }

  const resolved = resolveInputOrMissing(action.input ?? {}, context, params, filters, "write");

  if (!resolved.ok) {
    return { reason: blockedReason(resolved), status: "blocked" } satisfies ButtonState;
  }

  return {
    confirm: accessAt(procedurePathOf(action.call))?.destructive === true,
    status: "ready",
    variables: { ...resolved.input, workspace },
  } satisfies ButtonState;
};

const blockedReason = (
  resolved:
    | { missing: InputRef; reason: "missing" }
    | { filter: string; reason: "unchosen" }
    | { reason: "off" },
) => {
  switch (resolved.reason) {
    case "off": {
      return "It reads the period before, and Compare is off";
    }

    case "unchosen": {
      return `Pick a ${resolved.filter} first`;
    }

    default: {
      return unresolvedReason(resolved.missing, "works");
    }
  }
};

/** A `destructive` write asks first, though the activity log can still undo it. */
export const SpecButton = ({ node }: { node: UiNodeOf<"button"> }) => {
  const { slug } = useHost();

  const state = buttonStateOf(
    node.action,
    useSpecContext(),
    useSpecParams(),
    useSpecFilters(),
    slug,
  );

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
