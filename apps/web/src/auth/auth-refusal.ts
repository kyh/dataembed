import { z } from "zod";

const refusedSchema = z.object({
  error: z.unknown(),
  status: z.number(),
  statusText: z.string(),
});

const bodySchema = z.object({
  code: z.string().optional(),
  message: z.string().min(1).optional(),
});

/**
 * The server's refusal of a better-auth call, or null for any other error: an oRPC one, or
 * fetch's own when no answer came back.
 */
export const authRefusalOf = (cause: unknown) => {
  const refused = refusedSchema.safeParse(cause);

  if (!refused.success) {
    return null;
  }

  const body = bodySchema.safeParse(refused.data.error).data;

  return {
    body: refused.data.error,
    code: body?.code ?? null,
    message: body?.message ?? null,
    status: refused.data.status,
  };
};
