"use client";

import { useEffect, useEffectEvent } from "react";

/** The app's ⌘ (Ctrl) shortcuts by what they do, so a binding and the hint naming it can't drift. */
const SHORTCUTS = { commandMenu: "k", sidePanel: "j" } as const;

export type Shortcut = keyof typeof SHORTCUTS;

/** What a `Kbd` shows for it. */
export const shortcutHint = (shortcut: Shortcut) => `⌘${SHORTCUTS[shortcut].toUpperCase()}`;

/** ⌘ or Ctrl with the shortcut's key, anywhere on the page, while `enabled`. */
export const useModShortcut = (shortcut: Shortcut, enabled: boolean, onPress: () => void) => {
  const press = useEffectEvent(onPress);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const key = SHORTCUTS[shortcut];
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === key && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        press();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, shortcut]);
};
