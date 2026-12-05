"use client";

import { themeStyleOf } from "@repo/contract/theme/theme-style";

import { useLayout } from "#/components/layout/layout-editor.tsx";

import { SHELL } from "./shell-layout.ts";

/** The shell's theme over the base tokens; the base alone when the shell wears none. */
export const ThemeStyle = () => {
  const { theme } = useLayout(SHELL);

  const style = theme ? themeStyleOf(theme.theme) : "";

  return style === "" ? null : <style>{style}</style>;
};
