import type { IconName as LucideIconName } from "lucide-react/dynamic";
import { z } from "zod";

/** Icons an object can pick, in the picker's order (was app-icon.tsx OBJECT_ICONS). */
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

/** Every icon the app ships: objects' and its own (field types, plugins, sections, settings). */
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
  "panel-left",
  "phone",
  "plug",
  "search",
  "settings",
  "shapes",
  "sparkles",
  "square-check",
  "square-kanban",
  "type",
  "wand-sparkles",
] as const satisfies readonly LucideIconName[];
export type IconName = (typeof ICON_NAMES)[number];
export type ObjectIconName = (typeof OBJECT_ICON_NAMES)[number];

export const iconNameSchema = z.enum(ICON_NAMES);
/** An object's icon: agents see the list. */
export const objectIconSchema = z.enum(OBJECT_ICON_NAMES);
