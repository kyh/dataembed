"use client";

import { themeStyleOf } from "@repo/contract/theme/theme-style";
import { useQuery } from "@tanstack/react-query";

import { orpc } from "#/orpc/client.ts";

import { useWorkspaceSlug } from "./workspace-slug.ts";

/**
 * The shell's theme over the base tokens, from the layout the workspace's layout prefetched; the
 * base alone while that read is missing.
 */
export const ThemeStyle = () => {
  const workspace = useWorkspaceSlug();

  const theme = useQuery(orpc.layouts.get.queryOptions({ input: { surface: "shell", workspace } }))
    .data?.layout.theme;

  const style = theme ? themeStyleOf(theme.theme) : "";

  return style === "" ? null : <style>{style}</style>;
};
