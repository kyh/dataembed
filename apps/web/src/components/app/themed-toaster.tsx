"use client";

import { useLayoutEffect } from "react";
import { Toaster } from "@repo/ui/components/sonner";

import { reapplyStoredTheme, useTheme } from "./theme";

/**
 * Toasts in the palette the page is showing. Always mounted (the root layout), so it is also
 * where the stored theme is applied again.
 */
export const ThemedToaster = () => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- <html>'s `dark` class, which React resets to what the root layout renders on a development remount: the stored theme goes back on before that paints
  useLayoutEffect(reapplyStoredTheme, []);
  const { resolved } = useTheme();
  return <Toaster theme={resolved} />;
};
