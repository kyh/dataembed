// Clients act on a refusal by its typed `data`, never by its code or message alone: one code covers
// several refusals, and messages are for people.
import { z } from "zod";

/** A record write refused over one field, with no reason beside it. */
export const attributeErrorData = z.object({ attributeId: z.string() });

/**
 * - name-taken: CONFLICT. Another object or field has the name: read the names again.
 * - list-changed: BAD_REQUEST. A reorder didn't name the list as it is now: read it again.
 * - not-a-member: FORBIDDEN. The caller left or was removed from the workspace.
 * - table-changed: PRECONDITION_FAILED. A table or column is gone, whether known or just found:
 *   read the objects again (`attributeId` names the field when one is).
 * - schema-ran: PRECONDITION_FAILED. A schema change's SQL ran but its fields weren't set up: it
 *   stands, don't make it again; a sync has started.
 */
export const REFUSAL_REASONS = [
  "name-taken",
  "list-changed",
  "not-a-member",
  "table-changed",
  "schema-ran",
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export const refusalDataSchema = z.object({
  attributeId: z.string().optional(),
  reason: z.enum(REFUSAL_REASONS),
});
export type RefusalData = z.infer<typeof refusalDataSchema>;

const refusal = z.object({ data: refusalDataSchema });

/** Why whatever was thrown was refused, or null for an error without a reason. */
export const refusalReasonOf = (cause: unknown): RefusalReason | null => {
  const parsed = refusal.safeParse(cause);
  return parsed.success ? parsed.data.data.reason : null;
};
