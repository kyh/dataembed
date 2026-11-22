import { defineAppHotkeys } from "@tanstack/react-hotkeys";

/**
 * The app's shortcuts by what they do, each with what the shortcuts list (`?`) says of it, so a
 * binding, the label naming it and the list can't drift. Register one with `useHotkey(SHORTCUTS.x,
 * …)`; label it with `useHotkeyLabel(SHORTCUTS.x.defaultHotkey)`.
 */
export const SHORTCUTS = defineAppHotkeys({
  commandMenu: {
    hotkey: "Mod+K",
    meta: { group: "Anywhere", name: "Search records, pages and actions" },
  },
  formatQuery: { hotkey: "Alt+Shift+F", meta: { group: "SQL console", name: "Format the SQL" } },
  runQuery: {
    hotkey: "Mod+Enter",
    meta: { group: "SQL console", name: "Run the statement under the caret, or the selection" },
  },
  runQueryAll: {
    hotkey: "Mod+Shift+Enter",
    meta: { group: "SQL console", name: "Run every statement, one at a time" },
  },
  shortcuts: { hotkey: "?", meta: { group: "Anywhere", name: "Show keyboard shortcuts" } },
  sidePanel: { hotkey: "Mod+J", meta: { group: "Anywhere", name: "Open or close the copilot" } },
});
