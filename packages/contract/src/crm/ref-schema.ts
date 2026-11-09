// Agents and scripts hold slugs and names, the app holds ids: every input that names an object
// or an attribute takes either, and the service resolves it in the caller's workspace.
import { z } from "zod";

export const objectRefSchema = z.string().trim().min(1).max(100).describe("Object slug or id");

/** Matched as names compare (case, width and invisible characters aside); stored refs are ids. */
export const attributeRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe("Attribute slug, id or label");

/** What a stored config, and so an output, holds: the ref resolved, whatever the caller wrote. */
export const attributeIdSchema = attributeRefSchema.describe("Attribute id");

const uuidSchema = z.uuid();

export const isUuid = (text: string) => uuidSchema.safeParse(text).success;

/** A composite key's is a JSON array of its values. */
export const recordIdSchema = z
  .string()
  .min(1)
  .max(1000)
  .describe("Record id: its key's value (a JSON array for a composite key)");
