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

/** The shell's names for what the web app invokes and hears: Rust declares the same strings. */
export const DESKTOP_COMMANDS = {
  bridgeState: "bridge_state",
  checkForUpdates: "check_for_updates",
  downloadUpdate: "download_update",
  installUpdate: "install_update",
  pairBridge: "pair_bridge",
  unpairBridge: "unpair_bridge",
  updateState: "update_state",
} as const;

export const DESKTOP_EVENTS = {
  bridgeState: "bridge-state",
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
  onBridgeState: (listener: (state: DesktopBridgeState) => void) => () => void;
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
  "bridge_state" | "pair_bridge" | "unpair_bridge"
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
  downloadUpdate: async () => await ask(DESKTOP_COMMANDS.downloadUpdate),
  installUpdate: async () => await ask(DESKTOP_COMMANDS.installUpdate),
  onMenuAction: (listener) => subscribe(DESKTOP_EVENTS.menuAction, menuActionSchema, listener),
  onBridgeState: (listener) => subscribe(DESKTOP_EVENTS.bridgeState, bridgeStateSchema, listener),
  onUpdateState: (listener) => subscribe(DESKTOP_EVENTS.updateState, updateStateSchema, listener),
  pairBridge: async (code) => await askBridge(DESKTOP_COMMANDS.pairBridge, { code }),
  unpairBridge: async () => await askBridge(DESKTOP_COMMANDS.unpairBridge),
  updateState: async () => await ask(DESKTOP_COMMANDS.updateState),
};

/** The Mac app, or null in a browser tab. */
export const desktopBridge = () => (isTauri() ? tauriBridge : null);
