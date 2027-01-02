import type { SelectOptionColor } from "@repo/contract/field/field-schema";

/** The fill a select option's color takes in a chart: its chip's dot color. */
export const OPTION_FILLS = {
  amber: "var(--dot-amber)",
  blue: "var(--dot-blue)",
  gray: "color-mix(in oklab, var(--muted-foreground) 60%, transparent)",
  green: "var(--dot-green)",
  indigo: "var(--dot-indigo)",
  orange: "var(--dot-orange)",
  pink: "var(--dot-pink)",
  purple: "var(--dot-purple)",
  red: "var(--dot-red)",
  teal: "var(--dot-teal)",
} satisfies Record<SelectOptionColor, string>;
