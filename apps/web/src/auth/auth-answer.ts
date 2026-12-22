import { authRefusalOf } from "./auth-refusal.ts";

/** What a better-auth call came to: its data, or the server's refusal. */
export type AuthAnswer =
  | { data: unknown; error: null }
  | {
      data: null;
      error: { code?: string | undefined; message?: string | undefined; status: number };
    };

/**
 * A better-auth call's answer, for a form that shows a refusal in the page: `authClient` throws
 * every failure, and one the server didn't answer (fetch's own) is thrown on.
 */
export const answerOf = async (call: Promise<unknown>) => {
  try {
    return { data: await call, error: null } satisfies AuthAnswer;
  } catch (error) {
    const refusal = authRefusalOf(error);

    if (refusal === null) {
      throw error;
    }

    return {
      data: null,
      error: {
        code: refusal.code ?? undefined,
        message: refusal.message ?? undefined,
        status: refusal.status,
      },
    } satisfies AuthAnswer;
  }
};
