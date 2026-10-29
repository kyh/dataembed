"use client";

import { useLayoutEffect } from "react";
import { Toaster } from "@repo/ui/components/sonner";

import { reapplyStoredTheme, useTheme } from "./theme";

/**
 * Toasts in the palette the page is showing. Always mounted (the root layout), so it is also
 * where the stored theme is applied again after React resets <html> on a development remount,
 * before that paints.
 */
export const ThemedToaster = () => {
  useLayoutEffect(reapplyStoredTheme, []);
  const { resolved } = useTheme();
  return <Toaster theme={resolved} />;
};
