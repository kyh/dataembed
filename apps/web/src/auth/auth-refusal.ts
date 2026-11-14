import { z } from "zod";

/**
 * What better-auth's client rejects with when the server refuses a call made with
 * `fetchOptions: { throw: true }`: better-fetch's error, whose own `message` is only the HTTP
 * status text. The answer's body is in `error`.
 */
const refusedSchema = z.object({
  error: z.unknown(),
  status: z.number(),
  statusText: z.string(),
});

/** better-auth's own body. An OAuth step's carries the provider's fields instead. */
const bodySchema = z.object({
  code: z.string().optional(),
  message: z.string().min(1).optional(),
});

export interface AuthRefusal {
  /** The answer's body as it came: JSON, or text when it wasn't. */
  body: unknown;
  /** better-auth's code (`RESET_PASSWORD_DISABLED`), when the body has one. */
  code: string | null;
  /** better-auth's reason, when the body has one. */
  message: string | null;
  status: number;
}

/**
 * The server's refusal of a better-auth call, or null for any other error: an oRPC one, or
 * fetch's own when no answer came back.
 */
export const authRefusalOf = (cause: unknown): AuthRefusal | null => {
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
