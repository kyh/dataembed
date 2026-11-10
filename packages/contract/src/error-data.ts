// Clients act on a refusal by its typed `data`, never by its code or message alone: one code covers
// several refusals, and messages are for people.
import { z } from "zod";

export const attributeErrorData = z.object({ attributeId: z.string() });

export const NAME_TAKEN_REASON = "name-taken" as const;
export const nameTakenData = z.object({ reason: z.literal(NAME_TAKEN_REASON) });

export const LIST_CHANGED_REASON = "list-changed" as const;
export const listChangedData = z.object({ reason: z.literal(LIST_CHANGED_REASON) });

export const NOT_A_MEMBER_REASON = "not-a-member" as const;
export const notAMemberData = z.object({ reason: z.literal(NOT_A_MEMBER_REASON) });

export const TABLE_CHANGED_REASON = "table-changed" as const;
/** A table or column is gone, whether known or just found: read the objects again. */
export const tableChangedData = z.object({
  attributeId: z.string().optional(),
  reason: z.literal(TABLE_CHANGED_REASON),
});

export const SCHEMA_RAN_REASON = "schema-ran" as const;
/** A schema change's SQL ran but its fields weren't set up: it stands, and a sync has started. */
export const schemaRanData = z.object({ reason: z.literal(SCHEMA_RAN_REASON) });
