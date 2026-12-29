"use client";

import { accessAt } from "@repo/contract";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { procedurePathOf } from "@repo/contract/procedure-path";
import { useHost } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { useMutation } from "@tanstack/react-query";

import { procedureUtilsAt } from "#/orpc/client.ts";

import { planOf, useSpecScope } from "./use-spec-data.ts";

/** A `destructive` write asks first, though the activity log can still undo it. */
export const SpecButton = ({ node }: { node: UiNodeOf<"button"> }) => {
  const { slug } = useHost();

  const state = planOf(node.action, useSpecScope(), slug);
  const path = procedurePathOf(node.action.call);
  const write = useMutation(procedureUtilsAt(path).mutationOptions());

  const off = state.status === "off" ? "It reads the period before, and Compare is off" : undefined;

  const press = () => {
    if (state.status !== "readable") {
      return;
    }

    const { input } = state;

    if (accessAt(path)?.destructive === true) {
      alertDialog.open(`${node.label}?`, {
        action: {
          label: node.label,
          onClick: async () => {
            await write.mutateAsync(input);
          },
          variant: "destructive",
        },
        description: "It may overwrite what's stored. Undo it from the activity log.",
      });
    } else {
      write.mutate(input);
    }
  };

  return (
    <Button
      variant={node.variant === "outline" ? "secondary" : node.variant}
      size="sm"
      loading={write.isPending}
      disabled={state.status !== "readable"}
      focusableWhenDisabled
      title={state.status === "unavailable" ? state.reason : off}
      onClick={press}
    >
      {node.label}
    </Button>
  );
};
