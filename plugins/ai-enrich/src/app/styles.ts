/** Joins class names, dropping falsy entries. */
export const cx = (...classes: (string | false | null | undefined)[]): string =>
  classes.filter(Boolean).join(" ");

const CONTROL =
  "w-full min-w-0 rounded-md border border-input bg-input/30 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive/50 aria-invalid:ring-3 aria-invalid:ring-destructive/40 md:text-sm";

/** A textarea matching `@repo/ui`'s Input. */
export const TEXTAREA_CLASS = cx(CONTROL, "min-h-28 resize-y px-2.5 py-2 font-mono");

/** A native select matching `@repo/ui`'s Input. */
export const SELECT_CLASS = cx(CONTROL, "h-9 px-2");

/** A small rounded label, for options and verdicts. */
export const CHIP_CLASS =
  "inline-flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 text-xs font-medium";
