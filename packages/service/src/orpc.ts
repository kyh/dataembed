import { contract } from "@repo/contract";
import type { Access, PeopleAccess } from "@repo/contract/access";
import { getAccess } from "@repo/contract/access";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import type { AnyProcedure } from "@orpc/server";
import { implement, ORPCError, os as builder } from "@orpc/server";

import { scheduleSweep } from "./crm/bookkeeping-recovery";
import {
  databaseUnavailable,
  isDatabaseUnavailable,
  isUniqueViolation,
  toClientError,
} from "./crm/errors";
import { DataSourceError } from "./datasource/errors";
import type { ORPCContext } from "./orpc-context";
import { assertProcedureAccess } from "./workspace/procedure-access";
import { resolveWorkspace, unauthenticated } from "./workspace/resolve-workspace";

const base = builder.$context<ORPCContext>();

/**
 * Backstop for database failures the services don't translate themselves: a data-source failure
 * as `toClientError` maps it (its message is user-safe), a raw unique violation (two requests
 * claiming one name at once) as a CONFLICT the caller can retry, and our database unavailable
 * (connections refused or dropped, out of connections, shutting down) as SERVICE_UNAVAILABLE, an
 * outage, not an internal error (its cause still goes to the server log). Errors a service
 * already translated (an `ORPCError`, whose cause may be any of these) pass through with their
 * own, more precise message.
 */
const databaseFailuresAsClientErrors = base.middleware(async ({ next }) => {
  try {
    return await next();
  } catch (error) {
    if (error instanceof ORPCError) {
      throw error;
    }
    if (error instanceof DataSourceError) {
      throw toClientError(error);
    }
    if (isDatabaseUnavailable(error)) {
      console.error("[orpc] database unavailable", error);
      throw databaseUnavailable(error);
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
export const os = implement(contract).$context<ORPCContext>().use(databaseFailuresAsClientErrors);

/**
 * The procedure's declared access (`@repo/contract/access`). A procedure without one is refused:
 * access fails closed.
 */
const accessOf = (procedure: AnyProcedure): Access => {
  const declared = getAccess(procedure);
  if (!declared) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This operation declares no access, so nobody may call it.",
    });
  }
  return declared;
};

/** Whether a procedure acts outside any one workspace (`requireSession` serves it). */
const actsOutsideWorkspace = (declared: Access): declared is PeopleAccess =>
  declared.callers === "people" && declared.workspace === false;

/**
 * For the procedures that act outside any one workspace (`workspace: false`, people only):
 * requires a signed-in person and narrows `context.session` for the handler. An API key, a
 * connected app or the copilot gets FORBIDDEN with the procedure's `reason`; anyone else
 * UNAUTHORIZED. Apply it on the
 * implementer (`os.<feature>.use(requireSession)`) so it runs before input validation.
 *
 * @see https://orpc.dev/docs/middleware
 */
export const requireSession = base.middleware(({ context, next, procedure }) => {
  const declared = accessOf(procedure);
  if (!actsOutsideWorkspace(declared)) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This operation acts in a workspace: it is served with requireWorkspace.",
    });
  }
  const { principal } = context;
  switch (principal.kind) {
    case "session": {
      return next({ context: { session: principal.session } });
    }
    case "api_key":
    case "copilot":
    case "oauth": {
      throw new ORPCError("FORBIDDEN", { message: declared.reason });
    }
    case "anonymous":
    case "rejected": {
      throw unauthenticated(principal);
    }
    default: {
      throw principal satisfies never;
    }
  }
});

/**
 * Resolves `context.workspace` (organization, the acted-for person and role, scopes) from the
 * session, API key, connected app or copilot, and enforces the procedure's declared access
 * (`procedure-access.ts`): callers, the person's role now, then the scope. Apply it on the implementer — e.g.
 * `os.records.use(requireWorkspace).list` — so it runs before input validation: anonymous callers
 * get UNAUTHORIZED and refused ones FORBIDDEN without learning anything about the input. A
 * browser request names the workspace its page shows (`WORKSPACE_HEADER`); a session now in
 * another one gets CONFLICT. Every request of a workspace also sweeps its record write intents
 * after the response (`scheduleSweep`, throttled), so bookkeeping a write couldn't finish lands
 * while the workspace is in use.
 */
export const requireWorkspace = base.middleware(async ({ context, next, procedure }) => {
  const declared = accessOf(procedure);
  if (actsOutsideWorkspace(declared)) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This operation acts outside a workspace: it is served with requireSession.",
    });
  }
  const workspace = await resolveWorkspace(
    context.principal,
    context.headers.get(WORKSPACE_HEADER),
  );
  assertProcedureAccess(workspace, declared);
  scheduleSweep(workspace.organizationId);
  return next({ context: { workspace } });
});
