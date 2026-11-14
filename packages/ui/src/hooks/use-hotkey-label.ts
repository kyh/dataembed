"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { detectPlatform, formatForDisplay } from "@tanstack/react-hotkeys";
import type { DisplayHotkey } from "@tanstack/react-hotkeys";

/**
 * `formatForDisplay(hotkey)` as this device spells it: `⌘ K` on Apple's, `Ctrl+K` elsewhere. The
 * server can't tell, so it and the first client render spell it as Windows does.
 */
export const useHotkeyLabel = (hotkey: DisplayHotkey): string =>
  formatForDisplay(hotkey, { platform: useIsHydrated() ? detectPlatform() : "windows" });
