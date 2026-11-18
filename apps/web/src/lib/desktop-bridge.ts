import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { z } from "zod";

/**
 * The Mac app (apps/desktop) shows this site in its window and speaks to it only through this
 * contract. A shipped app keeps speaking it after the site moves on, so it only ever grows.
 */

/** Parses what `UpdateState` in apps/desktop/src-tauri/src/updater.rs serializes; keep the two in step. */
const updateStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.enum(["idle", "checking", "not-available"]) }),
  z.object({ status: z.literal("available"), version: z.string() }),
  z.object({ downloadPercent: z.number(), status: z.literal("downloading") }),
  z.object({ status: z.literal("downloaded"), version: z.string() }),
  z.object({ message: z.string(), status: z.literal("error") }),
]);

export type DesktopUpdateState = z.infer<typeof updateStateSchema>;

/** What the app menu sends (apps/desktop/src-tauri/src/menu.rs). */
const menuActionSchema = z.enum(["open-settings", "check-for-updates"]);

type DesktopMenuAction = z.infer<typeof menuActionSchema>;

export interface DesktopBridge {
  onMenuAction: (listener: (action: DesktopMenuAction) => void) => () => void;
  checkForUpdates: () => Promise<DesktopUpdateState>;
  /** What the app's last check found, without asking its feed again. */
  updateState: () => Promise<DesktopUpdateState>;
  downloadUpdate: () => Promise<DesktopUpdateState>;
  installUpdate: () => Promise<DesktopUpdateState>;
  onUpdateState: (listener: (state: DesktopUpdateState) => void) => () => void;
}

/**
 * Every frame from the app is parsed before the page sees it; one it does not know is dropped.
 * A registration the app refused delivers nothing and leaves nothing to detach.
 */
const register = async <T>(
  event: string,
  schema: z.ZodType<T>,
  listener: (value: T) => void,
): Promise<UnlistenFn | null> => {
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

// `listen` resolves its stop function later, so an early unsubscribe still detaches
const detach = async (registration: Promise<UnlistenFn | null>): Promise<void> => {
  const stop = await registration;
  stop?.();
};

const subscribe = <T>(
  event: string,
  schema: z.ZodType<T>,
  listener: (value: T) => void,
): (() => void) => {
  const registration = register(event, schema, listener);
  return () => {
    void detach(registration);
  };
};

/** A refused command, or an answer this page can't read, is a failed update: it offers Try again. */
const ask = async (command: string): Promise<DesktopUpdateState> => {
  try {
    return updateStateSchema.parse(await invoke<unknown>(command));
  } catch {
    return { message: "The app couldn't reach its updater.", status: "error" };
  }
};

const tauriBridge: DesktopBridge = {
  checkForUpdates: async () => await ask("check_for_updates"),
  downloadUpdate: async () => await ask("download_update"),
  installUpdate: async () => await ask("install_update"),
  onMenuAction: (listener) => subscribe("menu-action", menuActionSchema, listener),
  onUpdateState: (listener) => subscribe("update-state", updateStateSchema, listener),
  updateState: async () => await ask("update_state"),
};

/** The Mac app, or null in a browser tab. */
export const desktopBridge = (): DesktopBridge | null => (isTauri() ? tauriBridge : null);
