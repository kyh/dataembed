"use client";

import type { ShellFrame } from "@repo/contract/layout/layout-schema";
import { updateLayoutInput } from "@repo/contract/layout/layout-schema";
import { useMutation, useMutationState } from "@tanstack/react-query";

import { useLayout } from "#/components/layout/layout-editor.tsx";
import { orpc } from "#/orpc/client.ts";

import { SHELL } from "./shell-layout.ts";
import { useWorkspaceSlug } from "./workspace-slug.ts";

/** What shows around the page, a pick on its way included: the page alone, or the editor. */
export const useShellFrame = () => {
  const { frame } = useLayout(SHELL);

  const picked = useMutationState({
    filters: { mutationKey: orpc.layouts.update.mutationKey(), status: "pending" },
    select: (mutation) => updateLayoutInput.safeParse(mutation.state.variables),
  })
    .flatMap((input) => (input.success ? input.data.ops : []))
    .findLast((op) => op.op === "frame");

  return picked?.frame ?? frame ?? "page";
};

/** Picks it for the viewer; nothing is sent for the one that shows. */
export const usePickShellFrame = () => {
  const workspace = useWorkspaceSlug();
  const shown = useShellFrame();
  const { mutate } = useMutation(orpc.layouts.update.mutationOptions());

  return (frame: ShellFrame) => {
    if (frame !== shown) {
      mutate({ ...SHELL, ops: [{ frame, op: "frame" }], workspace });
    }
  };
};
