import { contract } from "@repo/contract";
import type { Access } from "@repo/contract/access";
import { getAccess } from "@repo/contract/access";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import type { AnyProcedure } from "@orpc/server";
import { implement, ORPCError, os as builder } from "@orpc/server";

import { scheduleSweep } from "./crm/bookkeeping-recovery";
import { isUniqueViolation } from "./crm/errors";
import type { ORPCContext } from "./orpc-context";
import { assertProcedureAccess } from "./workspace/procedure-access";
import { resolveWorkspace } from "./workspace/resolve-workspace";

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
const actsOutsideWorkspace = (declared: Access) =>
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
  if (declared.callers !== "people" || !actsOutsideWorkspace(declared)) {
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
    case "rejected": {
      throw new ORPCError("UNAUTHORIZED", { message: principal.message });
    }
    case "anonymous": {
      throw new ORPCError("UNAUTHORIZED", {
        message: "You must be logged in to access this resource",
      });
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
