import { z } from "zod";

/** A record write refused over one field, with no reason beside it. */
export const attributeErrorData = z.object({ attributeId: z.string() });

const refusalDataSchema = z.discriminatedUnion("reason", [
  z.object({ attributeId: z.string().optional(), reason: z.literal("table-changed") }),
  z.object({
    reason: z.enum([
      "name-taken",
      "list-changed",
      "not-a-member",
      "schema-ran",
      "may-have-saved",
      "bridge-offline",
    ]),
  }),
]);

export type RefusalData = z.infer<typeof refusalDataSchema>;

const refusal = z.object({ data: refusalDataSchema });

/** Why whatever was thrown was refused, or null for an error without a reason. */
export const refusalReasonOf = (cause: unknown) => {
  const parsed = refusal.safeParse(cause);

  return parsed.success ? parsed.data.data.reason : null;
};
