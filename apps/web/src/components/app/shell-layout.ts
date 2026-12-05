"use client";

import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { useQuery } from "@tanstack/react-query";

import { orpc } from "#/orpc/client.ts";

import { useWorkspaceSlug } from "./workspace-slug.ts";

export const SHELL = { surface: "shell" } as const satisfies LayoutTarget;

/**
 * The shell's stored layout, as the workspace's layout prefetched it, without suspending: undefined
 * while that read is missing. The shell editor's preview of in-flight changes is
 * `useLayoutEditorContext().layout`.
 */
export const useShellLayout = () => {
  const workspace = useWorkspaceSlug();

  return useQuery(orpc.layouts.get.queryOptions({ input: { ...SHELL, workspace } })).data?.layout;
};

export const besideOccupantOf = (layout: Layout) => {
  const place = layout.places.find((candidate) => candidate.place === "beside");

  return place?.sections.find((section) => section.id === place.occupant) ?? null;
};
