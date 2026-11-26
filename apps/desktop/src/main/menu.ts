import type { DesktopMenuAction } from "@repo/contract/bridge/desktop-shell-schema";
import { app, Menu } from "electron";
import type { MenuItemConstructorOptions } from "electron";

interface MenuActions {
  development: boolean;
  onCheckForUpdates: (() => void) | null;
  onMenuAction: (action: DesktopMenuAction) => void;
  onNewWindow: () => void;
}

const DEVELOPMENT_VIEW: MenuItemConstructorOptions[] = [
  { role: "reload" },
  { role: "toggleDevTools" },
  { type: "separator" },
];

/**
 * The standard macOS menu, plus Settings… (⌘,) and Bridge…, which the web app routes, New Window
 * (⌘N) in File, and Check for Updates… once updates are configured. Windows and Linux draw a menu
 * as a bar across the web app, so there the window has none.
 */
export const installMenu = ({
  development,
  onCheckForUpdates,
  onMenuAction,
  onNewWindow,
}: MenuActions) => {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);

    return;
  }

  const appMenu: MenuItemConstructorOptions[] = [
    { role: "about" },
    ...(onCheckForUpdates === null
      ? []
      : [{ click: onCheckForUpdates, label: "Check for Updates…" }]),
    { type: "separator" },
    {
      accelerator: "CmdOrCtrl+,",
      click: () => {
        onMenuAction("open-settings");
      },
      label: "Settings…",
    },
    {
      click: () => {
        onMenuAction("open-bridges");
      },
      label: "Bridge…",
    },
    { type: "separator" },
    { role: "services" },
    { type: "separator" },
    { role: "hide" },
    { role: "hideOthers" },
    { role: "unhide" },
    { type: "separator" },
    { role: "quit" },
  ];

  const fileMenu: MenuItemConstructorOptions[] = [
    { accelerator: "CmdOrCtrl+N", click: onNewWindow, label: "New Window" },
    { type: "separator" },
    { role: "close" },
  ];

  const viewMenu: MenuItemConstructorOptions[] = [
    ...(development ? DEVELOPMENT_VIEW : []),
    { role: "resetZoom" },
    { role: "zoomIn" },
    { role: "zoomOut" },
    { type: "separator" },
    { role: "togglefullscreen" },
  ];

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: app.name, submenu: appMenu },
      { label: "File", submenu: fileMenu },
      { role: "editMenu" },
      { label: "View", submenu: viewMenu },
      { role: "windowMenu" },
    ]),
  );
};
