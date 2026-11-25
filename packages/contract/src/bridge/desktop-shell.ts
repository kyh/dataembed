/**
 * What the web app invokes on the Mac app's shell (`apps/desktop`), and what the shell answers on,
 * as `window.desktopBridge` carries them. Both sides import these, so a name differs nowhere.
 */
export const DESKTOP_COMMANDS = {
  bridgeState: "bridge_state",
  checkForUpdates: "check_for_updates",
  discoverDatabases: "discover_databases",
  downloadUpdate: "download_update",
  installUpdate: "install_update",
  notify: "notify",
  pairBridge: "pair_bridge",
  takeConnection: "take_connection",
  unpairBridge: "unpair_bridge",
  updateState: "update_state",
} as const;

export type DesktopCommand = (typeof DESKTOP_COMMANDS)[keyof typeof DESKTOP_COMMANDS];

/** What the shell sends a window. */
export const DESKTOP_EVENTS = {
  bridgeState: "bridge-state",
  connectionLink: "connection-link",
  menuAction: "menu-action",
  updateState: "update-state",
} as const;

export type DesktopEvent = (typeof DESKTOP_EVENTS)[keyof typeof DESKTOP_EVENTS];

/** What the menu asks of the front window. */
export const DESKTOP_MENU_ACTIONS = ["open-settings", "open-bridges"] as const;

/** The shell's limits on a notification: it refuses a notice past them. */
export const NOTICE_LIMITS = { body: 400, tag: 200, title: 120 } as const;

/** The argument main hands the preload: the web app's origin, the only one it exposes the bridge to. */
export const DESKTOP_APP_ORIGIN_ARG = "--dataembed-app-origin=";

const COMMAND_NAMES: readonly string[] = Object.values(DESKTOP_COMMANDS);
const EVENT_NAMES: readonly string[] = Object.values(DESKTOP_EVENTS);

export const isDesktopCommand = (name: string): name is DesktopCommand =>
  COMMAND_NAMES.includes(name);

export const isDesktopEvent = (name: string): name is DesktopEvent => EVENT_NAMES.includes(name);

/** The IPC channel a command or an event travels on. */
export const desktopChannelOf = (name: DesktopCommand | DesktopEvent) => `desktop:${name}`;
