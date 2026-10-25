import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";

/** Badge classes per select option color (full class names, so Tailwind can see them). */
const OPTION_COLOR_CLASS_NAMES: Record<SelectOptionColor, string> = {
  amber: "border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-300",
  blue: "border-transparent bg-blue-500/15 text-blue-800 dark:text-blue-300",
  gray: "border-transparent bg-secondary text-secondary-foreground",
  green: "border-transparent bg-green-500/15 text-green-800 dark:text-green-300",
  indigo: "border-transparent bg-indigo-500/15 text-indigo-800 dark:text-indigo-300",
  orange: "border-transparent bg-orange-500/15 text-orange-800 dark:text-orange-300",
  pink: "border-transparent bg-pink-500/15 text-pink-800 dark:text-pink-300",
  purple: "border-transparent bg-purple-500/15 text-purple-800 dark:text-purple-300",
  red: "border-transparent bg-red-500/15 text-red-800 dark:text-red-300",
  teal: "border-transparent bg-teal-500/15 text-teal-800 dark:text-teal-300",
};

export const getSelectOptionColorClassName = (color: SelectOptionColor | undefined): string =>
  OPTION_COLOR_CLASS_NAMES[color ?? "gray"];
