import { z } from "zod";

/** The first window's label; File → New Window's are `window-2`, `window-3`… */
export const MAIN_LABEL = "main";

const OTHER_PREFIX = "window-";

/** The lowest `window-N` no open window holds, from 2. */
export const nextLabel = (open: readonly string[]) => {
  for (let number = 2; ; number += 1) {
    const label = `${OTHER_PREFIX}${number}`;

    if (!open.includes(label)) {
      return label;
    }
  }
};

const boundsSchema = z.object({
  height: z.int().positive(),
  maximized: z.boolean(),
  width: z.int().positive(),
  x: z.int(),
  y: z.int(),
});

/** Where each window was, by label: its size, its place and whether it was maximized, never shown. */
export const placesSchema = z.record(z.string(), boundsSchema);

export type Places = z.infer<typeof placesSchema>;
