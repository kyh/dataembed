import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { z } from "zod";

const updateStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }),
  z.object({ status: z.literal("available"), version: z.string() }),
  z.object({ downloadPercent: z.number(), status: z.literal("downloading") }),
  z.object({ status: z.literal("downloaded"), version: z.string() }),
  z.object({ message: z.string(), status: z.literal("error") }),
]);

export type DesktopUpdateState = z.infer<typeof updateStateSchema>;

const bridgeStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unpaired") }),
  z.object({
    name: z.string(),
    status: z.literal("running"),
    target: z.string(),
    tunnels: z.number(),
    workspace: z.string(),
  }),
  z.object({
    message: z.string(),
    name: z.string(),
    status: z.literal("reconnecting"),
    target: z.string(),
  }),
  z.object({ message: z.string(), status: z.literal("error") }),
]);

export type DesktopBridgeState = z.infer<typeof bridgeStateSchema>;

const passwordOutcomeSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("saved") }),
  z.object({ message: z.string(), status: z.literal("error") }),
]);

type DesktopPasswordOutcome = z.infer<typeof passwordOutcomeSchema>;

const discoveredSchema = z.object({
  computer: z.string(),
  found: z.array(
    z.object({
      database: z.string().nullable(),
      hasPassword: z.boolean(),
      host: z.string(),
      name: z.string(),
      note: z.string().nullable(),
      port: z.number(),
      source: z.string(),
      user: z.string().nullable(),
    }),
  ),
});

export type DesktopDiscovered = z.infer<typeof discoveredSchema>;

/** The shell's limits (`notify.rs`): it refuses a notice past them. */
export const NOTICE_LIMITS = { body: 400, tag: 200, title: 120 } as const;

export interface DesktopNotice {
  body: string;
  /** A path of the web app's, opened in this window when the notification is clicked. */
  path: `/${string}`;
  /** What the notice is about: the same tag is shown once, whichever window asks. */
  tag: string;
  title: string;
}

const notifyOutcomeSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("shown") }),
  z.object({ status: z.literal("in-focus") }),
  z.object({ status: z.literal("duplicate") }),
  z.object({ status: z.literal("throttled") }),
  z.object({ message: z.string(), status: z.literal("refused") }),
]);

type DesktopNotifyOutcome = z.infer<typeof notifyOutcomeSchema>;

/** The shell's names for what the web app invokes and hears: Rust declares the same strings. */
export const DESKTOP_COMMANDS = {
  bridgeState: "bridge_state",
  checkForUpdates: "check_for_updates",
  discoverDatabases: "discover_databases",
  downloadUpdate: "download_update",
  installUpdate: "install_update",
  notify: "notify",
  pairBridge: "pair_bridge",
  saveBridgePassword: "save_bridge_password",
  takeConnection: "take_connection",
  unpairBridge: "unpair_bridge",
  updateState: "update_state",
} as const;

export const DESKTOP_EVENTS = {
  bridgeState: "bridge-state",
  connectionLink: "connection-link",
  menuAction: "menu-action",
  updateState: "update-state",
} as const;

export const DESKTOP_MENU_ACTIONS = ["open-settings", "open-bridges"] as const;

const menuActionSchema = z.enum(DESKTOP_MENU_ACTIONS);

type DesktopMenuAction = z.infer<typeof menuActionSchema>;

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
  /**
   * Saves a database's password in this Mac's Keychain, for its paired target: the server never
   * sees it. null from an app released before it could.
   */
  saveBridgePassword: (login: {
    database: string;
    password: string;
    user: string;
  }) => Promise<DesktopPasswordOutcome | null>;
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

const register = async <T>(event: string, schema: z.ZodType<T>, listener: (value: T) => void) => {
  try {
    return await listen<unknown>(event, ({ payload }) => {
      const parsed = schema.safeParse(payload);

      if (parsed.success) {
        listener(parsed.data);
      }
    });
  } catch {
    return null;
  }
};

const detach = async (registration: Promise<UnlistenFn | null>) => {
  const stop = await registration;
  stop?.();
};

const subscribe = <T>(event: string, schema: z.ZodType<T>, listener: (value: T) => void) => {
  const registration = register(event, schema, listener);

  return () => {
    void detach(registration);
  };
};

type UpdateCommand = Exclude<
  (typeof DESKTOP_COMMANDS)[keyof typeof DESKTOP_COMMANDS],
  | "bridge_state"
  | "discover_databases"
  | "notify"
  | "pair_bridge"
  | "save_bridge_password"
  | "take_connection"
  | "unpair_bridge"
>;

const ask = async (command: UpdateCommand) => {
  try {
    return updateStateSchema.parse(await invoke<unknown>(command));
  } catch {
    return {
      message: "The app couldn't reach its updater.",
      status: "error",
    } satisfies DesktopUpdateState;
  }
};

const askBridge = async (
  command: "pair_bridge" | "unpair_bridge",
  args: Record<string, string> = {},
) => {
  try {
    return bridgeStateSchema.parse(await invoke<unknown>(command, args));
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : String(error),
      status: "error",
    } satisfies DesktopBridgeState;
  }
};

const tauriBridge: DesktopBridge = {
  bridgeState: async () => {
    try {
      return bridgeStateSchema.parse(await invoke<unknown>(DESKTOP_COMMANDS.bridgeState));
    } catch {
      return null;
    }
  },
  checkForUpdates: async () => await ask(DESKTOP_COMMANDS.checkForUpdates),
  discoverDatabases: async () => {
    try {
      return discoveredSchema.parse(await invoke<unknown>(DESKTOP_COMMANDS.discoverDatabases));
    } catch {
      return null;
    }
  },
  downloadUpdate: async () => await ask(DESKTOP_COMMANDS.downloadUpdate),
  installUpdate: async () => await ask(DESKTOP_COMMANDS.installUpdate),
  notify: async (notice) => {
    try {
      return notifyOutcomeSchema.parse(await invoke<unknown>(DESKTOP_COMMANDS.notify, { notice }));
    } catch {
      return null;
    }
  },
  onConnectionLink: (listener) =>
    subscribe(DESKTOP_EVENTS.connectionLink, z.unknown(), () => listener()),
  onMenuAction: (listener) => subscribe(DESKTOP_EVENTS.menuAction, menuActionSchema, listener),
  onBridgeState: (listener) => subscribe(DESKTOP_EVENTS.bridgeState, bridgeStateSchema, listener),
  onUpdateState: (listener) => subscribe(DESKTOP_EVENTS.updateState, updateStateSchema, listener),
  pairBridge: async (code) => await askBridge(DESKTOP_COMMANDS.pairBridge, { code }),
  saveBridgePassword: async (login) => {
    try {
      return passwordOutcomeSchema.parse(
        await invoke<unknown>(DESKTOP_COMMANDS.saveBridgePassword, login),
      );
    } catch {
      return null;
    }
  },
  takeConnection: async () => {
    try {
      return z
        .string()
        .nullable()
        .parse(await invoke<unknown>(DESKTOP_COMMANDS.takeConnection));
    } catch {
      return null;
    }
  },
  unpairBridge: async () => await askBridge(DESKTOP_COMMANDS.unpairBridge),
  updateState: async () => await ask(DESKTOP_COMMANDS.updateState),
};

/** The Mac app, or null in a browser tab. */
export const desktopBridge = () => (isTauri() ? tauriBridge : null);
