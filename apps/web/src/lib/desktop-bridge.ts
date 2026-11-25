import { DESKTOP_COMMANDS, DESKTOP_EVENTS } from "@repo/contract/bridge/desktop-shell";
import type { DesktopCommand, DesktopEvent } from "@repo/contract/bridge/desktop-shell";
import {
  desktopBridgeStateSchema,
  desktopDiscoveredSchema,
  desktopMenuActionSchema,
  desktopNotifyOutcomeSchema,
  desktopUpdateStateSchema,
} from "@repo/contract/bridge/desktop-shell-schema";
import type {
  DesktopBridgeState,
  DesktopDiscovered,
  DesktopMenuAction,
  DesktopNotifyOutcome,
  DesktopUpdateState,
} from "@repo/contract/bridge/desktop-shell-schema";
import { z } from "zod";

export type {
  DesktopBridgeState,
  DesktopDiscovered,
  DesktopUpdateState,
} from "@repo/contract/bridge/desktop-shell-schema";

export { NOTICE_LIMITS } from "@repo/contract/bridge/desktop-shell";

export interface DesktopNotice {
  body: string;
  /** A path of the web app's, opened in this window when the notification is clicked. */
  path: `/${string}`;
  /** What the notice is about: the same tag is shown once, whichever window asks. */
  tag: string;
  title: string;
}

export interface DesktopBridge {
  onMenuAction: (listener: (action: DesktopMenuAction) => void) => () => void;
  checkForUpdates: () => Promise<DesktopUpdateState>;
  /** What there is to show, without asking the app's feed again. */
  updateState: () => Promise<DesktopUpdateState>;
  downloadUpdate: () => Promise<DesktopUpdateState>;
  installUpdate: () => Promise<DesktopUpdateState>;
  onUpdateState: (listener: (state: DesktopUpdateState) => void) => () => void;
  /** null from an app released before it could run a bridge. */
  bridgeState: () => Promise<DesktopBridgeState | null>;
  /** Claims a pairing code for this app, which relays while it is open. */
  pairBridge: (code: string) => Promise<DesktopBridgeState>;
  unpairBridge: () => Promise<DesktopBridgeState>;
  /** The Postgres this Mac seems to reach, never a password; null from an app before it could. */
  discoverDatabases: () => Promise<DesktopDiscovered | null>;
  onBridgeState: (listener: (state: DesktopBridgeState) => void) => () => void;
  /**
   * A native notification, shown only while no window of the app has the focus; null from an app
   * released before it could show one.
   */
  notify: (notice: DesktopNotice) => Promise<DesktopNotifyOutcome | null>;
  /** The connection string a `postgres://` link brought, once; null when there is none. */
  takeConnection: () => Promise<string | null>;
  /** A `postgres://` link arrived for this window: take it with `takeConnection`. */
  onConnectionLink: (listener: () => void) => () => void;
}

type CommandArgument = { code: string } | { notice: DesktopNotice };

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what the shell sends crosses the preload unparsed, and each listener's schema parses it
type ShellListener = (payload: unknown) => void;

interface NativeBridge {
  // oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns -- the shell's answers and arguments cross the preload as structured clones, parsed on each side
  invoke: (command: DesktopCommand, argument?: unknown) => Promise<unknown>;
  on: (event: DesktopEvent, listener: ShellListener) => () => void;
}

declare global {
  interface Window {
    /** The Mac app's preload sets it, on the web app's origin only (`apps/desktop/src/preload`). */
    desktopBridge?: unknown;
  }
}

const nativeBridgeSchema = z.object({ invoke: z.function(), on: z.function() });

const isNative = (value: unknown): value is NativeBridge =>
  nativeBridgeSchema.safeParse(value).success;

const subscribe =
  (native: NativeBridge) =>
  <T>(event: DesktopEvent, schema: z.ZodType<T>, listener: (value: T) => void) => {
    try {
      return native.on(event, (payload) => {
        const parsed = schema.safeParse(payload);

        if (parsed.success) {
          listener(parsed.data);
        }
      });
    } catch {
      return () => null;
    }
  };

const bridgeOf = (native: NativeBridge) => {
  const listen = subscribe(native);

  const read = async <T>(
    command: DesktopCommand,
    schema: z.ZodType<T>,
    argument?: CommandArgument,
  ) => {
    try {
      return schema.parse(await native.invoke(command, argument));
    } catch {
      return null;
    }
  };

  const ask = async (command: DesktopCommand) =>
    (await read(command, desktopUpdateStateSchema)) ??
    ({
      message: "The app couldn't reach its updater.",
      status: "error",
    } satisfies DesktopUpdateState);

  const askBridge = async (command: DesktopCommand, argument?: CommandArgument) => {
    try {
      return desktopBridgeStateSchema.parse(await native.invoke(command, argument));
    } catch (error) {
      return {
        bridge: null,
        message: error instanceof Error ? error.message : String(error),
        status: "error",
      } satisfies DesktopBridgeState;
    }
  };

  return {
    bridgeState: async () => await read(DESKTOP_COMMANDS.bridgeState, desktopBridgeStateSchema),
    checkForUpdates: async () => await ask(DESKTOP_COMMANDS.checkForUpdates),
    discoverDatabases: async () =>
      await read(DESKTOP_COMMANDS.discoverDatabases, desktopDiscoveredSchema),
    downloadUpdate: async () => await ask(DESKTOP_COMMANDS.downloadUpdate),
    installUpdate: async () => await ask(DESKTOP_COMMANDS.installUpdate),
    notify: async (notice) =>
      await read(DESKTOP_COMMANDS.notify, desktopNotifyOutcomeSchema, { notice }),
    onBridgeState: (listener) =>
      listen(DESKTOP_EVENTS.bridgeState, desktopBridgeStateSchema, listener),
    onConnectionLink: (listener) =>
      listen(DESKTOP_EVENTS.connectionLink, z.unknown(), () => listener()),
    onMenuAction: (listener) =>
      listen(DESKTOP_EVENTS.menuAction, desktopMenuActionSchema, listener),
    onUpdateState: (listener) =>
      listen(DESKTOP_EVENTS.updateState, desktopUpdateStateSchema, listener),
    pairBridge: async (code) => await askBridge(DESKTOP_COMMANDS.pairBridge, { code }),
    takeConnection: async () => await read(DESKTOP_COMMANDS.takeConnection, z.string().nullable()),
    unpairBridge: async () => await askBridge(DESKTOP_COMMANDS.unpairBridge),
    updateState: async () => await ask(DESKTOP_COMMANDS.updateState),
  } satisfies DesktopBridge;
};

/** The Mac app, or null in a browser tab. */
export const desktopBridge = () => {
  if (typeof window === "undefined") {
    return null;
  }

  const native = window.desktopBridge;

  return isNative(native) ? bridgeOf(native) : null;
};
