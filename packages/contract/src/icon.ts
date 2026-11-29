import type { IconName as LucideIconName } from "lucide-react/dynamic";
import { z } from "zod";

/** In the picker's order. */
export const OBJECT_ICON_NAMES = [
  "box",
  "briefcase",
  "building",
  "building-2",
  "calendar",
  "car",
  "chart-line",
  "circle-dollar-sign",
  "clipboard-list",
  "credit-card",
  "database",
  "eye",
  "file-text",
  "flag",
  "folder",
  "globe",
  "graduation-cap",
  "handshake",
  "heart",
  "inbox",
  "landmark",
  "layers",
  "lightbulb",
  "mail",
  "map-pin",
  "megaphone",
  "package",
  "rocket",
  "shopping-cart",
  "star",
  "store",
  "table",
  "tag",
  "target",
  "ticket",
  "truck",
  "user",
  "users",
  "wrench",
  "zap",
] as const satisfies readonly LucideIconName[];

export const ICON_NAMES = [
  ...OBJECT_ICON_NAMES,
  "activity",
  "align-left",
  "arrow-up-right",
  "bot",
  "braces",
  "calendar-clock",
  "circle-chevron-down",
  "hash",
  "house",
  "layout-template",
  "link",
  "list",
  "list-checks",
  "list-restart",
  "message-square-text",
  "palette",
  "panel-left",
  "phone",
  "plug",
  "search",
  "settings",
  "shapes",
  "sparkles",
  "square-check",
  "square-kanban",
  "square-terminal",
  "type",
  "wand-sparkles",
  "workflow",
] as const satisfies readonly LucideIconName[];

export const iconNameSchema = z.enum(ICON_NAMES);

/** Reads an icon kept in stored config: one a later build no longer has shows as the plug. */
export const storedIconSchema = iconNameSchema.catch("plug");

export type IconName = z.infer<typeof iconNameSchema>;

export type ObjectIconName = (typeof OBJECT_ICON_NAMES)[number];

export const objectIconSchema = z.enum(OBJECT_ICON_NAMES);
