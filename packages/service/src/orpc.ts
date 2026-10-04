import { db } from "@repo/db/drizzle-client";
import { contract } from "@repo/contract";
import { implement, ORPCError, os as builder } from "@orpc/server";

import type { Session } from "./auth/auth";
import { auth } from "./auth/auth";

/**
 * Builds the per-request context. Callers supply headers rather than reading
 * them here, so the same code serves the fetch handler and the in-process RSC
 * router client, which have no shared request object. The headers stay on the
 * context because procedures read them directly (the anonymous create rate
 * limit hashes the client IP; startRun resolves the eve origin).
 *
 * @see https://orpc.dev/docs/context
 */
export const createORPCContext = async (opts: {
  headers: Headers;
  /**
   * Pass an already-resolved session to reuse it. RSC callers have usually
   * resolved one via the cached `getSession()` before prefetching; without
   * this they'd pay a second session lookup, because React's cache keys on the
   * function, so a separate `auth.api.getSession` call never dedupes with it.
   * `null` means "resolved, and nobody is logged in" — only `undefined` triggers
   * a lookup here.
   */
  session?: Session | null;
}) => {
  const session =
    opts.session === undefined
      ? await auth.api.getSession({ headers: opts.headers })
      : opts.session;

  return {
    db,
    headers: opts.headers,
    session,
  };
};

export type ORPCContext = Awaited<ReturnType<typeof createORPCContext>>;

/**
 * Implements @repo/contract. `.use` on the implementer (`os.<feature>.use(…)`)
 * runs before input validation; `.use` on a procedure runs after it. Feature
 * routers are plain objects: `.router()` would re-apply implementer middleware.
 *
 * @see https://orpc.dev/docs/contract/implementation
 */
export const os = implement(contract).$context<ORPCContext>();

/**
 * Requires a session, and narrows `context.session.user` to non-nullable for
 * the handler. Pairs with `protectedBase`; apply it on the implementer
 * (`os.<feature>.use(requireSession)`) so an anonymous caller gets UNAUTHORIZED
 * rather than BAD_REQUEST.
 *
 * @see https://orpc.dev/docs/middleware
 */
export const requireSession = builder.$context<ORPCContext>().middleware(({ context, next }) => {
  if (!context.session?.user) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "You must be logged in to access this resource",
    });
  }
  return next({
    context: {
      // infers the `session` as non-nullable
      session: { ...context.session, user: context.session.user },
    },
  });
});
