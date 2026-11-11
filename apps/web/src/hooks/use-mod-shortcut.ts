"use client";

import { useModKeyHint, useShortcut } from "@repo/ui/hooks/use-shortcut";

/** The app's ⌘ (Ctrl) shortcuts by what they do, so a binding and the hint naming it can't drift. */
const SHORTCUTS = { commandMenu: "k", sidePanel: "j" } as const;

export type Shortcut = keyof typeof SHORTCUTS;

/** What a `Kbd` shows for it, as this device spells ⌘ (Ctrl). */
export const useShortcutHint = (shortcut: Shortcut) => useModKeyHint(SHORTCUTS[shortcut]);

/** ⌘ or Ctrl with the shortcut's key, anywhere on the page (text fields too), while `enabled`. */
export const useModShortcut = (shortcut: Shortcut, enabled: boolean, onPress: () => void) =>
  useShortcut(`mod+${SHORTCUTS[shortcut]}`, enabled, onPress, { inTextFields: true });
