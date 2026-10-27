import { db } from "@repo/db/drizzle-client";
import { contract } from "@repo/contract";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { implement, ORPCError, os as builder } from "@orpc/server";

import type { ApiKeyAuthResult } from "./api-keys/api-key-auth";
import { authenticateApiKey, bearerApiKey } from "./api-keys/api-key-auth";
import type { Session } from "./auth/auth";
import { auth } from "./auth/auth";
import { scheduleSweep } from "./crm/bookkeeping-recovery";
import { isUniqueViolation } from "./crm/errors";
import { resolveWorkspace } from "./workspace/resolve-workspace";
import type { WorkspaceAccess } from "./workspace/workspace-context";

/**
 * Builds the per-request context. Callers supply headers rather than reading
 * them here, so the same code serves the fetch handlers and the in-process RSC
 * router client, which have no shared request object.
 *
 * A request authenticates with either a better-auth session cookie or a
 * workspace API key (`Authorization: Bearer de_…`). A bearer API key wins: the
 * session is not looked up, so a script's key never inherits a browser's
 * cookie. An invalid key is kept as a failed result so `requireWorkspace` can
 * say why it was rejected.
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
  const token = bearerApiKey(opts.headers);
  const apiKey: ApiKeyAuthResult | null = token ? await authenticateApiKey(token) : null;
  let session: Session | null = null;
  if (!token) {
    session =
      opts.session === undefined
        ? await auth.api.getSession({ headers: opts.headers })
        : opts.session;
  }

  return {
    apiKey,
    db,
    headers: opts.headers,
    session,
  };
};

export type ORPCContext = Awaited<ReturnType<typeof createORPCContext>>;

const base = builder.$context<ORPCContext>();

/**
 * Backstop for unique-constraint races the services don't resolve themselves (two requests
 * claiming one name at once): a raw unique violation reaching the API is a CONFLICT the caller can
 * retry, not an internal error. Errors a service already translated (an `ORPCError`, whose cause
 * may be the violation) pass through with their own, more precise message.
 */
const uniqueViolationsAsConflict = base.middleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error instanceof ORPCError) {
      throw error;
    }
    if (isUniqueViolation(error)) {
      throw new ORPCError("CONFLICT", {
        cause: error,
        message: "That name is already taken. Try again.",
      });
    }
    throw error;
  }
});

/**
 * Implements @repo/contract. `.use` on the implementer (`os.<feature>.use(…)`)
 * runs before input validation; `.use` on a procedure runs after it. Feature
 * routers are plain objects: `.router()` would re-apply implementer middleware.
 *
 * @see https://orpc.dev/docs/contract/implementation
 */
export const os = implement(contract).$context<ORPCContext>().use(uniqueViolationsAsConflict);

/**
 * Requires a session, and narrows `context.session.user` to non-nullable for
 * the handler. Apply it on the implementer (`os.<feature>.use(requireSession)`)
 * so an anonymous caller gets UNAUTHORIZED rather than BAD_REQUEST.
 *
 * @see https://orpc.dev/docs/middleware
 */
export const requireSession = base.middleware(({ context, next }) => {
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

/**
 * Resolves `context.workspace` (organization, actor, scopes) from the session
 * or API key, and enforces `access`: an API-key scope (`records:read`, …),
 * `"any"` authenticated principal, or `"session"` (people only: settings, data
 * sources, API keys, AI). Apply it on the implementer — e.g.
 * `os.records.use(requireWorkspace("records:read")).list` — so it runs before
 * input validation: anonymous callers get UNAUTHORIZED and under-scoped keys
 * FORBIDDEN without learning anything about the input. A browser request names the workspace
 * its page shows (`WORKSPACE_HEADER`); a session now in another one gets CONFLICT. Every request
 * of a workspace also sweeps its record write intents after the response (`scheduleSweep`,
 * throttled), so bookkeeping a write couldn't finish lands while the workspace is in use.
 */
export const requireWorkspace = (access: WorkspaceAccess) =>
  base.middleware(async ({ context, next }) => {
    const workspace = await resolveWorkspace(
      {
        apiKey: context.apiKey,
        expectedOrganizationId: context.headers.get(WORKSPACE_HEADER),
        session: context.session,
      },
      access,
    );
    scheduleSweep(workspace.organizationId);
    return next({ context: { workspace } });
  });
