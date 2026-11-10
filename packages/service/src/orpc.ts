import { contract } from "@repo/contract";
import type { Access } from "@repo/contract/access";
import { getAccess } from "@repo/contract/access";
import { actsInWorkspace, workspaceInput } from "@repo/contract/base";
import type { AnyProcedure } from "@orpc/server";
import { implement, ORPCError, os as builder } from "@orpc/server";

import { holdForApproval } from "./agent/approval-requests";
import { AgentPlatformError, agentPlatformClientError } from "./agent/platform";
import { databaseUnavailable, isUniqueViolation, nameTaken, toClientError } from "./crm/errors";
import { DataSourceError } from "./datasource/errors";
import { isDatabaseUnavailable } from "./datasource/driver-error";
import type { ORPCContext, RequestPrincipal } from "./orpc-context";
import { assertProcedureAccess } from "./workspace/procedure-access";
import { resolveWorkspace, unauthenticated } from "./workspace/resolve-workspace";
import type { WorkspaceContext } from "./workspace/workspace-context";

const base = builder.$context<ORPCContext>();

/**
 * A raw unique violation (two requests claiming one name) becomes a retryable CONFLICT, and our
 * database unavailable SERVICE_UNAVAILABLE, an outage. A source's or the agent platform's failure
 * is mapped by its own module. An `ORPCError` passes through: its message is more precise.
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
    if (error instanceof AgentPlatformError) {
      throw agentPlatformClientError(error);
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

// `.use` on the implementer runs before input validation; on a procedure, after it. Feature routers
// are plain objects: `.router()` would re-apply implementer middleware.
export const os = implement(contract).$context<ORPCContext>().use(databaseFailuresAsClientErrors);

/** A procedure without one is refused: access fails closed. */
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
 * Nothing is resolved: the handler limits calls per client address itself. A call with a refused
 * credential is still told so.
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

const isCredential = (principal: RequestPrincipal) =>
  principal.kind === "api_key" || principal.kind === "agent" || principal.kind === "oauth";

/** On the implementer, so it runs before input validation. */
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
    case "agent":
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

/** A context keeps its principal object for the request, so a render resolves membership once. */
const resolvedWorkspaces = new WeakMap<RequestPrincipal, Map<string, Promise<WorkspaceContext>>>();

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
 * On the implementer, before input validation, so a refused caller learns nothing about the input:
 * it reads the slug from the raw input. A people-only procedure refuses other callers with its
 * `reason` before any workspace is resolved, whatever slug they named.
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
