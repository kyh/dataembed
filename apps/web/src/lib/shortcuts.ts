import type { HotkeyChord } from "@tanstack/react-hotkeys";

/** The app's shortcuts by what they do, so a binding and the label naming it can't drift. */
export const SHORTCUTS = {
  commandMenu: "Mod+K",
  sidePanel: "Mod+J",
} as const satisfies Record<string, HotkeyChord>;
