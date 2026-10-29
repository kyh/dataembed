/**
 * The typed `data` some refusals carry, so a client acts on what went wrong by it, never by the
 * error's code or message alone (one code covers several refusals, and messages are for people).
 * Read one with its schema (`nameTakenData.safeParse(error.data)`); a refusal it doesn't match is
 * another kind. The stale tab's CONFLICT carries `STALE_WORKSPACE_REASON`
 * (`workspace/workspace-schema.ts`), and a record write whose outcome is unknown
 * `outcomeUnknownData` (`record/record-schema.ts`).
 */
import { z } from "zod";

/**
 * The data of a BAD_REQUEST about one attribute: the attribute's id. A record write's value for
 * it (one it doesn't take, a read-only one, or one a constraint of its column refused when the
 * database names the column, as for NOT NULL), or a filter or sort its column can't take.
 */
export const attributeErrorData = z.object({ attributeId: z.string() });

/**
 * `data.reason` of a CONFLICT over a name or slug another object, field or data source of the
 * workspace already has, or that another write took at the same moment: the names the caller read
 * are out of date.
 */
export const NAME_TAKEN_REASON = "name-taken" as const;
export const nameTakenData = z.object({ reason: z.literal(NAME_TAKEN_REASON) });

/**
 * `data.reason` of an `attributes.reorder` BAD_REQUEST whose list isn't the object's attributes
 * as they are now: one was added or deleted since the caller read them.
 */
export const ATTRIBUTES_CHANGED_REASON = "attributes-changed" as const;
export const attributesChangedData = z.object({ reason: z.literal(ATTRIBUTES_CHANGED_REASON) });
