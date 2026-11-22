import { z } from "zod";

/** A composite key's is a JSON array of its values. */
export const recordIdSchema = z
  .string()
  .min(1)
  .max(1000)
  .describe("Record id: its key's value (a JSON array for a composite key)");
