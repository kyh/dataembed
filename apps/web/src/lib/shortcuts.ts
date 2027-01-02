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
  chatBar: {
    hotkey: "Mod+J",
    meta: { group: "Anywhere", name: "Open or fold the chat bar's conversation" },
  },
  closeQueryTab: {
    hotkey: "Alt+W",
    meta: { group: "SQL console", name: "Close the query tab" },
  },
  editQueryWithAi: {
    hotkey: "Mod+K",
    meta: { group: "SQL console", name: "Edit the selection, or the tab, with AI (in the editor)" },
  },
  fixQueryWithAi: {
    hotkey: "Mod+I",
    meta: { group: "SQL console", name: "Fix the failed statement with AI" },
  },
  formatQuery: { hotkey: "Alt+Shift+F", meta: { group: "SQL console", name: "Format the SQL" } },
  newQueryTab: { hotkey: "Alt+N", meta: { group: "SQL console", name: "Open a new query tab" } },
  queryLog: {
    hotkey: "Alt+L",
    meta: { group: "SQL console", name: "Show what this console sent, this session" },
  },
  runQuery: {
    hotkey: "Mod+Enter",
    meta: { group: "SQL console", name: "Run the statement under the caret, or the selection" },
  },
  runQueryAll: {
    hotkey: "Mod+Shift+Enter",
    meta: { group: "SQL console", name: "Run every statement, in order" },
  },
  sidebar: { hotkey: "Mod+\\", meta: { group: "Anywhere", name: "Show or hide the sidebar" } },
  shortcuts: { hotkey: "?", meta: { group: "Anywhere", name: "Show keyboard shortcuts" } },
  suggestQuery: {
    hotkey: "Alt+\\",
    meta: { group: "SQL console", name: "Ask AI to suggest what comes next (in the editor)" },
  },
});
