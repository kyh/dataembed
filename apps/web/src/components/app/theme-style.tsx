"use client";

import { themeStyleOf } from "@repo/contract/theme/theme-style";

import { useShellLayout } from "./shell-layout.ts";

/**
 * The shell's theme over the base tokens, from the layout the workspace's layout prefetched; the
 * base alone while that read is missing.
 */
export const ThemeStyle = () => {
  const theme = useShellLayout()?.theme;

  const style = theme ? themeStyleOf(theme.theme) : "";

  return style === "" ? null : <style>{style}</style>;
};
