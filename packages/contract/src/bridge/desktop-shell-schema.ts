import { z } from "zod";

import { DESKTOP_MENU_ACTIONS } from "./desktop-shell.ts";

export const desktopUpdateStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }),
  z.object({ status: z.literal("available"), version: z.string() }),
  z.object({ downloadPercent: z.number(), status: z.literal("downloading") }),
  z.object({ status: z.literal("downloaded"), version: z.string() }),
  z.object({ status: z.literal("installing"), version: z.string() }),
  z.object({ message: z.string(), status: z.literal("error") }),
]);

/** What the shell's updater is doing, as a page shows it. */
export type DesktopUpdateState = z.infer<typeof desktopUpdateStateSchema>;

/**
 * `bridge` is the id of the bridge this app's own pairing names, so "Use this Mac" pairs that one
 * again and never another computer's of the same name.
 */
export const desktopBridgeStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unpaired") }),
  z.object({
    bridge: z.string(),
    name: z.string(),
    status: z.literal("running"),
    tunnels: z.number(),
    workspace: z.string(),
  }),
  z.object({
    bridge: z.string(),
    message: z.string(),
    name: z.string(),
    status: z.literal("reconnecting"),
  }),
  z.object({ bridge: z.string().nullable(), message: z.string(), status: z.literal("error") }),
]);

export type DesktopBridgeState = z.infer<typeof desktopBridgeStateSchema>;

export const desktopDiscoveredSchema = z.object({
  computer: z.string(),
  found: z.array(
    z.object({
      database: z.string().nullable(),
      /** `.pgpass` holds a password for it, which the bridge signs in with: never sent. */
      hasPassword: z.boolean(),
      host: z.string(),
      name: z.string(),
      port: z.number(),
      source: z.string(),
      user: z.string().nullable(),
    }),
  ),
});

export type DesktopDiscovered = z.infer<typeof desktopDiscoveredSchema>;

export const desktopNoticeSchema = z.object({
  body: z.string(),
  /** A path of the web app's, opened in the asking window when the notification is clicked. */
  path: z.string(),
  /** What the notice is about: the same tag is shown once, whichever window asks. */
  tag: z.string(),
  title: z.string(),
});

export const desktopNotifyOutcomeSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("shown") }),
  z.object({ status: z.literal("in-focus") }),
  z.object({ status: z.literal("duplicate") }),
  z.object({ status: z.literal("throttled") }),
  z.object({ message: z.string(), status: z.literal("refused") }),
]);

export type DesktopNotifyOutcome = z.infer<typeof desktopNotifyOutcomeSchema>;

export const desktopMenuActionSchema = z.enum(DESKTOP_MENU_ACTIONS);

export type DesktopMenuAction = z.infer<typeof desktopMenuActionSchema>;
