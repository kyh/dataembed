/**
 * How inputs name the things they act on. Agents and scripts hold slugs and names, the app holds
 * ids: every input that names an object or an attribute takes either, and the service resolves
 * it in the caller's workspace.
 */
import { z } from "zod";

/** An object of the workspace: its id or its slug (e.g. `"people"`, in any case). */
export const objectRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe('Object id or slug (e.g. "people")');

/**
 * An attribute of the object being read or written: its id, its slug (e.g. `"email"`) or its
 * label, matched as names compare (case, width and invisible characters aside; an object's labels
 * are unique by that rule). What is stored (a view's config, an object's label attribute) names
 * ids.
 */
export const attributeRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('Attribute id, slug (e.g. "email") or label');

const uuidSchema = z.uuid();

/** Whether `text` is a UUID: a ref that names something by its id rather than a slug or a name. */
export const isUuid = (text: string) => uuidSchema.safeParse(text).success;

/** A record of an object: its key's value (a JSON array of the values for a composite key). */
export const recordIdSchema = z
  .string()
  .min(1)
  .max(1000)
  .describe("Record id: its key's value (a JSON array of the values for a composite key)");
