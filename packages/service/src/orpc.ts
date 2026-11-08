import { contract } from "@repo/contract";
import type { Access } from "@repo/contract/access";
import { getAccess } from "@repo/contract/access";
import { actsInWorkspace, workspaceInput } from "@repo/contract/base";
import type { AnyProcedure } from "@orpc/server";
import { implement, ORPCError, os as builder } from "@orpc/server";

import { holdForApproval } from "./agent/approval-requests";
import { databaseUnavailable, isUniqueViolation, nameTaken, toClientError } from "./crm/errors";
import { DataSourceError } from "./datasource/errors";
import { isDatabaseUnavailable } from "./datasource/postgres/driver-error";
import type { ORPCContext, RequestPrincipal } from "./orpc-context";
import { assertProcedureAccess } from "./workspace/procedure-access";
import { resolveWorkspace, unauthenticated } from "./workspace/resolve-workspace";
import type { WorkspaceContext } from "./workspace/workspace-context";

const base = builder.$context<ORPCContext>();

/**
 * Backstop for database failures the services don't translate themselves: a data-source failure
 * as `toClientError` maps it (its message is user-safe), a raw unique violation (two requests
 * claiming one name at once) as a name-taken CONFLICT (`nameTaken`) the caller can retry, and our
 * database unavailable (connections refused or dropped, out of connections, shutting down) as
 * SERVICE_UNAVAILABLE, an outage, not an internal error (its cause still goes to the server log).
 * Errors a service already translated (an `ORPCError`, whose cause may be any of these) pass
 * through with their own, more precise message.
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
      throw nameTaken("That name is already taken. Try again.", error);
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

const servedByAllowAnyone = () =>
  new ORPCError("INTERNAL_SERVER_ERROR", {
    message: "This operation is open to anyone: it is served with allowAnyone.",
  });

/**
 * For the procedures anyone may call, signed in or not (`publicBase`, `callers: "anyone"`): what a
 * visitor to the site does. Nothing is resolved for the handler, which limits calls per client
 * address itself; a call with a credential that was refused is still told so. Apply it on the
 * implementer, like the others.
 */
export const allowAnyone = base.middleware(({ context, next, procedure }) => {
  const declared = accessOf(procedure);
  if (actsInWorkspace(procedure) || declared.callers !== "anyone") {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message:
        "This operation isn't open to anyone: it is served with requireSession or requireWorkspace.",
    });
  }
  const { principal } = context;
  if (principal.kind === "rejected") {
    throw unauthenticated(principal);
  }
  return next();
});

/** A credential acting for a person: an API key, a connected app or the copilot. */
const isCredential = (principal: RequestPrincipal) =>
  principal.kind === "api_key" || principal.kind === "copilot" || principal.kind === "oauth";

/**
 * For the procedures that act outside any one workspace (`sessionBase`, people only): requires a
 * signed-in person and narrows `context.session` for the handler. An API key, a connected app or
 * the copilot gets FORBIDDEN with the procedure's `reason`; anyone else UNAUTHORIZED. Apply it on
 * the implementer (`os.<feature>.use(requireSession)`) so it runs before input validation.
 *
 * @see https://orpc.dev/docs/middleware
 */
export const requireSession = base.middleware(({ context, next, procedure }) => {
  const declared = accessOf(procedure);
  if (declared.callers === "anyone") {
    throw servedByAllowAnyone();
  }
  if (actsInWorkspace(procedure) || declared.callers !== "people") {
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
 * Each request's workspaces, by its principal and the slug a call names: a context is created
 * once per request (a route handler's call, a server render, one agent tool call) and keeps its
 * principal object, so a render that prefetches several procedures resolves the membership once.
 */
const resolvedWorkspaces = new WeakMap<RequestPrincipal, Map<string, Promise<WorkspaceContext>>>();

/** The workspace `requested` names, for the principal (`resolveWorkspace`), once per request. */
const workspaceOf = (context: ORPCContext, requested: string | null) => {
  const { principal } = context;
  if (requested === null) {
    return resolveWorkspace(principal, requested);
  }
  let known = resolvedWorkspaces.get(principal);
  if (known === undefined) {
    known = new Map();
    resolvedWorkspaces.set(principal, known);
  }
  let workspace = known.get(requested);
  if (workspace === undefined) {
    workspace = resolveWorkspace(principal, requested);
    known.set(requested, workspace);
  }
  return workspace;
};

/**
 * Resolves `context.workspace` (organization, the acted-for person and role, scope) for the
 * workspace the call's input names (`workspace`, its slug), from the session, API key, connected
 * app or copilot, once per request, and enforces the procedure's declared access
 * (`procedure-access.ts`): callers, the person's role now, then the scope; an irreversible call by
 * anyone but a person signed in then waits for approval (`agent/approval-requests.ts`). Apply it on the
 * implementer — e.g. `os.records.use(requireWorkspace).list` — so it runs before input validation:
 * anonymous callers get UNAUTHORIZED and refused ones FORBIDDEN without learning anything about
 * the input. It reads the slug from the raw input for that reason. A procedure only people may
 * call refuses an API key, a connected app or the copilot with its `reason` before any workspace
 * is resolved, so they hear why whatever slug they named, or none.
 */
export const requireWorkspace = base.middleware(async ({ context, next, procedure }, input) => {
  const declared = accessOf(procedure);
  if (declared.callers === "anyone") {
    throw servedByAllowAnyone();
  }
  if (!actsInWorkspace(procedure)) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This operation acts outside a workspace: it is served with requireSession.",
    });
  }
  if (declared.callers === "people" && isCredential(context.principal)) {
    throw new ORPCError("FORBIDDEN", { message: declared.reason });
  }
  const requested = workspaceInput.safeParse(input).data?.workspace ?? null;
  const workspace = await workspaceOf(context, requested);
  assertProcedureAccess(workspace, declared);
  await holdForApproval({
    access: declared,
    context,
    input,
    organizationId: workspace.organizationId,
  });
  return next({ context: { workspace } });
});
