"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { detectPlatform, useFormatForDisplay } from "@tanstack/react-hotkeys";
import type { DisplayHotkey } from "@tanstack/react-hotkeys";

/**
 * `formatForDisplay(hotkey)` as this device spells it: `⌘ K` on Apple's, `Ctrl+K` elsewhere. The
 * server can't tell, so it and the first client render spell it as Windows does.
 */
export const useHotkeyLabel = (hotkey: DisplayHotkey) => {
  const formatForDisplay = useFormatForDisplay();

  return formatForDisplay(hotkey, { platform: useIsHydrated() ? detectPlatform() : "windows" });
};

/** The platform's `Mod` key on its own, as `useHotkeyLabel` spells it: `⌘` or `Ctrl`. */
export const useModLabel = () => {
  const formatForDisplay = useFormatForDisplay();
  const platform = useIsHydrated() ? detectPlatform() : "windows";

  return formatForDisplay(platform === "mac" ? "Meta" : "Control", { platform });
};
