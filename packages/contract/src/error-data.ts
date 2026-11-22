import { z } from "zod";

/** A record write refused over one field, with no reason beside it. */
export const attributeErrorData = z.object({ attributeId: z.string() });

const refusalDataSchema = z.discriminatedUnion("reason", [
  z.object({ attributeId: z.string().optional(), reason: z.literal("table-changed") }),
  z.object({ dataSource: z.string().nullable(), reason: z.literal("needs-password") }),
  z.object({
    reason: z.enum([
      "name-taken",
      "list-changed",
      "not-a-member",
      "schema-ran",
      "may-have-saved",
      "bridge-offline",
      "bridge-online",
    ]),
  }),
]);

export type RefusalData = z.infer<typeof refusalDataSchema>;

const refusal = z.object({ data: refusalDataSchema });

const refusalOf = (cause: unknown) => {
  const parsed = refusal.safeParse(cause);

  return parsed.success ? parsed.data.data : null;
};

/** Why whatever was thrown was refused, or null for an error without a reason. */
export const refusalReasonOf = (cause: unknown) => refusalOf(cause)?.reason ?? null;

/**
 * The local source whose computer asked for its password, when that is why `cause` was refused:
 * its id, or null for details not saved yet.
 */
export const passwordAskOf = (cause: unknown) => {
  const data = refusalOf(cause);

  return data?.reason === "needs-password" ? { dataSource: data.dataSource } : null;
};
