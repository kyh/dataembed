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

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what the shell sends crosses the preload unparsed, and each listener's schema parses it
type ShellListener = (payload: unknown) => void;

type NativeArgument = DesktopNotice | string;

// oxlint-disable-next-line anti-slop/no-unknown-returns -- the shell's answers cross the preload as structured clones, parsed here
type NativeCall = (argument?: NativeArgument) => Promise<unknown>;

type NativeOn = (listener: ShellListener) => () => void;

interface NativeBridge {
  bridgeState: NativeCall;
  checkForUpdates: NativeCall;
  discoverDatabases: NativeCall;
  downloadUpdate: NativeCall;
  installUpdate: NativeCall;
  notify: NativeCall;
  onBridgeState: NativeOn;
  onConnectionLink: NativeOn;
  onMenuAction: NativeOn;
  onUpdateState: NativeOn;
  pairBridge: NativeCall;
  takeConnection: NativeCall;
  unpairBridge: NativeCall;
  updateState: NativeCall;
}

declare global {
  interface Window {
    /** The Mac app's preload sets it, on the web app's origin only (`apps/desktop/src/preload`). */
    desktopBridge?: unknown;
  }
}

const nativeBridgeSchema = z.object({
  bridgeState: z.function(),
  checkForUpdates: z.function(),
  discoverDatabases: z.function(),
  downloadUpdate: z.function(),
  installUpdate: z.function(),
  notify: z.function(),
  onBridgeState: z.function(),
  onConnectionLink: z.function(),
  onMenuAction: z.function(),
  onUpdateState: z.function(),
  pairBridge: z.function(),
  takeConnection: z.function(),
  unpairBridge: z.function(),
  updateState: z.function(),
});

const isNative = (value: unknown): value is NativeBridge =>
  nativeBridgeSchema.safeParse(value).success;

const listen = <T>(on: NativeOn, schema: z.ZodType<T>, listener: (value: T) => void) => {
  try {
    return on((payload) => {
      const parsed = schema.safeParse(payload);

      if (parsed.success) {
        listener(parsed.data);
      }
    });
  } catch {
    return () => null;
  }
};

const read = async <T>(call: NativeCall, schema: z.ZodType<T>, argument?: NativeArgument) => {
  try {
    return schema.parse(await call(argument));
  } catch {
    return null;
  }
};

const askUpdater = async (call: NativeCall) =>
  (await read(call, desktopUpdateStateSchema)) ??
  ({
    message: "The app couldn't reach its updater.",
    status: "error",
  } satisfies DesktopUpdateState);

const askBridge = async (call: NativeCall, argument?: NativeArgument) => {
  try {
    return desktopBridgeStateSchema.parse(await call(argument));
  } catch (error) {
    return {
      bridge: null,
      message: error instanceof Error ? error.message : String(error),
      status: "error",
    } satisfies DesktopBridgeState;
  }
};

const bridgeOf = (native: NativeBridge) =>
  ({
    bridgeState: async () => await read(native.bridgeState, desktopBridgeStateSchema),
    checkForUpdates: async () => await askUpdater(native.checkForUpdates),
    discoverDatabases: async () => await read(native.discoverDatabases, desktopDiscoveredSchema),
    downloadUpdate: async () => await askUpdater(native.downloadUpdate),
    installUpdate: async () => await askUpdater(native.installUpdate),
    notify: async (notice) => await read(native.notify, desktopNotifyOutcomeSchema, notice),
    onBridgeState: (listener) => listen(native.onBridgeState, desktopBridgeStateSchema, listener),
    onConnectionLink: (listener) =>
      listen(native.onConnectionLink, z.unknown(), () => {
        listener();
      }),
    onMenuAction: (listener) => listen(native.onMenuAction, desktopMenuActionSchema, listener),
    onUpdateState: (listener) => listen(native.onUpdateState, desktopUpdateStateSchema, listener),
    pairBridge: async (code) => await askBridge(native.pairBridge, code),
    takeConnection: async () => await read(native.takeConnection, z.string().nullable()),
    unpairBridge: async () => await askBridge(native.unpairBridge),
    updateState: async () => await askUpdater(native.updateState),
  }) satisfies DesktopBridge;

/** The Mac app, or null in a browser tab. */
export const desktopBridge = () => {
  if (typeof window === "undefined") {
    return null;
  }

  const native = window.desktopBridge;

  return isNative(native) ? bridgeOf(native) : null;
};
