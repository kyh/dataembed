"use client";

import { Toaster } from "@repo/ui/components/sonner";

import { useTheme } from "./theme";

/** Toasts in the palette the page is showing. */
export const ThemedToaster = () => {
  const { resolved } = useTheme();
  return <Toaster theme={resolved} />;
};
