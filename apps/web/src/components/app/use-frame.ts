"use client";

import { useQuery } from "@tanstack/react-query";
import { use } from "react";

import { orpc } from "#/orpc/client.ts";

import { WorkspaceSlug } from "./workspace-slug.ts";

/** The worn template's frame; `sidebar` while the shell's layout is unread or outside a workspace. */
export const useFrame = () => {
  const workspace = use(WorkspaceSlug);

  const template = useQuery({
    ...orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace: workspace ?? "" } }),
    enabled: workspace !== null,
  }).data?.layout.template;

  return template?.frame ?? "sidebar";
};
