import type { DesktopCommandKey, DesktopEventKey } from "@repo/contract/bridge/desktop-shell";
import {
  desktopAnswerSchemas,
  desktopMenuActionSchema,
  desktopUpdateStateSchema,
} from "@repo/contract/bridge/desktop-shell-schema";
import type {
  DesktopBridgeState,
  DesktopDiscovered,
  DesktopMenuAction,
  desktopNoticeSchema,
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

/** `path`: a path of the web app's, opened in this window when the notification is clicked. */
export type DesktopNotice = z.input<typeof desktopNoticeSchema> & { path: `/${string}` };

/**
 * The Mac app's shell, as the page asks it. A shell released before a command answers it with that
 * command's fallback (null, or an error state), and never fires an event it predates.
 */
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
  /** Stops relaying, gives up the pairing and forgets the passwords kept for it. */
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

declare global {
  interface Window {
    /** The Mac app's preload sets it, on the web app's origin only (`apps/desktop/src/preload`). */
    desktopBridge?: unknown;
  }
}

const shellSchema = z.record(z.string(), z.unknown());

type Shell = z.infer<typeof shellSchema>;

const isCall = (value: unknown): value is NativeCall => typeof value === "function";

const isOn = (value: unknown): value is NativeOn => typeof value === "function";

const OUTDATED = "This version of the Mac app can't do that: update it.";

const unsubscribed = () => null;

const listen = <T>(
  shell: Shell,
  name: DesktopEventKey,
  schema: z.ZodType<T>,
  listener: (value: T) => void,
) => {
  const on = shell[name];

  if (!isOn(on)) {
    return unsubscribed;
  }

  try {
    return on((payload) => {
      const parsed = schema.safeParse(payload);

      if (parsed.success) {
        listener(parsed.data);
      }
    });
  } catch {
    return unsubscribed;
  }
};

const read = async <T>(
  shell: Shell,
  name: DesktopCommandKey,
  schema: z.ZodType<T>,
  argument?: NativeArgument,
) => {
  const call = shell[name];

  if (!isCall(call)) {
    return null;
  }

  try {
    return schema.parse(await call(argument));
  } catch {
    return null;
  }
};

const askUpdater = async (shell: Shell, name: DesktopCommandKey) =>
  (await read(shell, name, desktopUpdateStateSchema)) ??
  ({
    message: "The app couldn't reach its updater.",
    status: "error",
  } satisfies DesktopUpdateState);

const askBridge = async (shell: Shell, name: DesktopCommandKey, argument?: NativeArgument) => {
  const call = shell[name];

  if (!isCall(call)) {
    return { bridge: null, message: OUTDATED, status: "error" } satisfies DesktopBridgeState;
  }

  try {
    return desktopAnswerSchemas.bridgeState.parse(await call(argument));
  } catch (error) {
    return {
      bridge: null,
      message: error instanceof Error ? error.message : String(error),
      status: "error",
    } satisfies DesktopBridgeState;
  }
};

/** The page's side of what the shell exposes, asking each command and event by name. */
export const bridgeOf = (shell: Shell) =>
  ({
    bridgeState: async () => await read(shell, "bridgeState", desktopAnswerSchemas.bridgeState),
    checkForUpdates: async () => await askUpdater(shell, "checkForUpdates"),
    discoverDatabases: async () =>
      await read(shell, "discoverDatabases", desktopAnswerSchemas.discoverDatabases),
    downloadUpdate: async () => await askUpdater(shell, "downloadUpdate"),
    installUpdate: async () => await askUpdater(shell, "installUpdate"),
    notify: async (notice) => await read(shell, "notify", desktopAnswerSchemas.notify, notice),
    onBridgeState: (listener) =>
      listen(shell, "onBridgeState", desktopAnswerSchemas.bridgeState, listener),
    onConnectionLink: (listener) =>
      listen(shell, "onConnectionLink", z.unknown(), () => {
        listener();
      }),
    onMenuAction: (listener) => listen(shell, "onMenuAction", desktopMenuActionSchema, listener),
    onUpdateState: (listener) => listen(shell, "onUpdateState", desktopUpdateStateSchema, listener),
    pairBridge: async (code) => await askBridge(shell, "pairBridge", code),
    takeConnection: async () =>
      await read(shell, "takeConnection", desktopAnswerSchemas.takeConnection),
    unpairBridge: async () => await askBridge(shell, "unpairBridge"),
    updateState: async () => await askUpdater(shell, "updateState"),
  }) satisfies DesktopBridge;

const exposed = typeof window === "undefined" ? null : shellSchema.safeParse(window.desktopBridge);

const bridge = exposed?.success === true ? bridgeOf(exposed.data) : null;

/** The Mac app, or null in a browser tab; render reads it with `useDesktopBridge`. */
export const desktopBridge = () => bridge;
