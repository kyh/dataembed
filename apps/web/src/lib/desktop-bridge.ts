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

/** The shell's names for what the web app invokes and hears: Rust declares the same strings. */
export const DESKTOP_COMMANDS = {
  checkForUpdates: "check_for_updates",
  downloadUpdate: "download_update",
  installUpdate: "install_update",
  updateState: "update_state",
} as const;

export const DESKTOP_EVENTS = { menuAction: "menu-action", updateState: "update-state" } as const;

export const DESKTOP_MENU_ACTIONS = ["open-settings"] as const;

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

const ask = async (command: (typeof DESKTOP_COMMANDS)[keyof typeof DESKTOP_COMMANDS]) => {
  try {
    return updateStateSchema.parse(await invoke<unknown>(command));
  } catch {
    return {
      message: "The app couldn't reach its updater.",
      status: "error",
    } satisfies DesktopUpdateState;
  }
};

const tauriBridge: DesktopBridge = {
  checkForUpdates: async () => await ask(DESKTOP_COMMANDS.checkForUpdates),
  downloadUpdate: async () => await ask(DESKTOP_COMMANDS.downloadUpdate),
  installUpdate: async () => await ask(DESKTOP_COMMANDS.installUpdate),
  onMenuAction: (listener) => subscribe(DESKTOP_EVENTS.menuAction, menuActionSchema, listener),
  onUpdateState: (listener) => subscribe(DESKTOP_EVENTS.updateState, updateStateSchema, listener),
  updateState: async () => await ask(DESKTOP_COMMANDS.updateState),
};

/** The Mac app, or null in a browser tab. */
export const desktopBridge = () => (isTauri() ? tauriBridge : null);
