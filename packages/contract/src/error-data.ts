/**
 * The typed `data` some refusals carry, so a client acts on what went wrong by it, never by the
 * error's code or message alone (one code covers several refusals, and messages are for people).
 * Read one with its schema (`nameTakenData.safeParse(error.data)`); a refusal it doesn't match is
 * another kind.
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
 * `data.reason` of a reorder's BAD_REQUEST (`attributes.reorder`, `objects.reorder`,
 * `views.reorder`) whose list isn't what it orders as it is now: one was added or deleted since
 * the caller read them.
 */
export const LIST_CHANGED_REASON = "list-changed" as const;
export const listChangedData = z.object({ reason: z.literal(LIST_CHANGED_REASON) });

/**
 * `data.reason` of a FORBIDDEN for a signed-in person's call in a workspace they aren't a member
 * of: one they were removed from while its page was open, or one that doesn't exist. Their page
 * of it can't do anything more; the app re-renders it, which shows that they have no access.
 */
export const NOT_A_MEMBER_REASON = "not-a-member" as const;
export const notAMemberData = z.object({ reason: z.literal(NOT_A_MEMBER_REASON) });

/**
 * `data.reason` of a PRECONDITION_FAILED for a table or column the database no longer has: the
 * object's table is gone (a sync flagged it missing), or a statement found it or a column changed
 * since the source was last read, which starts a sync. The objects the caller read are out of
 * date.
 */
export const TABLE_CHANGED_REASON = "table-changed" as const;
export const tableChangedData = z.object({ reason: z.literal(TABLE_CHANGED_REASON) });
