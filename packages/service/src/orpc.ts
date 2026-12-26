import type { AnyProcedure } from "@orpc/server";
import { os as builder, implement, ORPCError } from "@orpc/server";
import { contract } from "@repo/contract";
import type { AgentAccess, PeopleAccess, PublicAccess } from "@repo/contract/access";
import { getAccess, opensToVisitors } from "@repo/contract/access";
import { actsInWorkspace, workspaceInput } from "@repo/contract/base";
import { PUBLIC_DEMO_SLUG } from "@repo/contract/workspace/workspace-paths";

import { agentPlatformClientError, AgentPlatformError } from "./agent/platform.ts";
import { holdForApproval } from "./approval/approval-requests.ts";
import { rateLimitAddressOf } from "./auth/auth.ts";
import { resyncAfterRefusal } from "./data-source/drift.ts";
import { publicDemoWorkspaceId } from "./demo/public-demo-workspace.ts";
import { databaseUnavailable, isUniqueViolation, nameTaken, toClientError } from "./errors.ts";
import type { ORPCContext, RequestPrincipal } from "./orpc-context.ts";
import { isCredential } from "./orpc-context.ts";
import { isDatabaseUnavailable } from "./postgres/driver-error.ts";
import { DataSourceError } from "./postgres/errors.ts";
import { RATE_LIMITS, takeRateLimit } from "./rate-limit.ts";
import { assertProcedureAccess } from "./workspace/procedure-access.ts";
import { resolveWorkspace, unauthenticated } from "./workspace/resolve-workspace.ts";
import type { OpenedWorkspace, WorkspaceContext } from "./workspace/workspace-context.ts";
import { visitorWorkspace } from "./workspace/workspace-context.ts";

const base = builder.$context<ORPCContext>();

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

export const os = implement(contract).$context<ORPCContext>().use(databaseFailuresAsClientErrors);

const accessOf = (procedure: AnyProcedure) => {
  const declared = getAccess(procedure);

  if (!declared) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "This operation declares no access, so nobody may call it.",
    });
  }

  return declared;
};

type Serving =
  | { access: PublicAccess; by: "allowAnyone" }
  | { access: PeopleAccess; by: "requireSession" }
  | { access: AgentAccess | PeopleAccess; by: "allowVisitors" }
  | { access: AgentAccess | PeopleAccess; by: "requireWorkspace" };

const servingOf = (procedure: AnyProcedure) => {
  const access = accessOf(procedure);
  const inWorkspace = actsInWorkspace(procedure);

  switch (access.callers) {
    case "anyone": {
      return (inWorkspace ? null : { access, by: "allowAnyone" }) satisfies Serving | null;
    }

    case "people": {
      if (inWorkspace && opensToVisitors(access)) {
        return { access, by: "allowVisitors" } satisfies Serving | null;
      }

      return (
        inWorkspace ? { access, by: "requireWorkspace" } : { access, by: "requireSession" }
      ) satisfies Serving | null;
    }

    case "agents": {
      if (inWorkspace && opensToVisitors(access)) {
        return { access, by: "allowVisitors" } satisfies Serving | null;
      }

      return (inWorkspace ? { access, by: "requireWorkspace" } : null) satisfies Serving | null;
    }

    default: {
      const exhaustive: never = access;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const misserved = (serving: Serving | null) =>
  new ORPCError("INTERNAL_SERVER_ERROR", {
    message:
      serving === null
        ? "This operation's access fits no middleware, so nobody may call it."
        : `This operation is served with ${serving.by}.`,
  });

/**
 * Nothing is resolved: the handler limits calls per client address itself. A call with a refused
 * credential is still told so.
 */
export const allowAnyone = base.middleware(async ({ context, next, procedure }) => {
  const serving = servingOf(procedure);

  if (serving?.by !== "allowAnyone") {
    throw misserved(serving);
  }

  const { principal } = context;

  if (principal.kind === "rejected") {
    throw unauthenticated(principal);
  }

  return await next();
});

/** On the implementer, so it runs before input validation. */
export const requireSession = base.middleware(async ({ context, next, procedure }) => {
  const serving = servingOf(procedure);

  if (serving?.by !== "requireSession") {
    throw misserved(serving);
  }

  const { principal } = context;

  if (principal.kind === "user") {
    return await next({ context: { session: principal.session } });
  }

  if (isCredential(principal) || principal.kind === "visitor_session") {
    throw new ORPCError("FORBIDDEN", { message: serving.access.reason });
  }

  throw unauthenticated(principal);
});

const resolvedWorkspaces = new WeakMap<RequestPrincipal, Map<string, Promise<WorkspaceContext>>>();

const workspaceOf = async (context: ORPCContext, requested: string | null) => {
  const { principal } = context;

  if (requested === null) {
    return await resolveWorkspace(principal, requested);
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

  return await workspace;
};

const resyncingAfter = async <T>(workspaceId: string, run: () => Promise<T>) => {
  try {
    return await run();
  } catch (error) {
    await resyncAfterRefusal(workspaceId, [error]);
    throw error;
  }
};

const requestedOf = ({ data }: ReturnType<typeof workspaceInput.safeParse>) =>
  data?.workspace ?? null;

const refuseCredential = (declared: AgentAccess | PeopleAccess, principal: RequestPrincipal) => {
  if (
    declared.callers === "people" &&
    (isCredential(principal) || principal.kind === "visitor_session")
  ) {
    throw new ORPCError("FORBIDDEN", { message: declared.reason });
  }
};

/**
 * On the implementer, before input validation, so a refused caller learns nothing about the input:
 * it reads the slug from the raw input. A people-only procedure refuses other callers with its
 * `reason` before any workspace is resolved, whatever slug they named.
 */
export const requireWorkspace = base.middleware(async ({ context, next, procedure }, input) => {
  const serving = servingOf(procedure);

  if (serving?.by !== "requireWorkspace") {
    throw misserved(serving);
  }

  const declared = serving.access;

  refuseCredential(declared, context.principal);
  const workspace = await workspaceOf(context, requestedOf(workspaceInput.safeParse(input)));
  assertProcedureAccess(workspace, declared);

  return await holdForApproval(
    { access: declared, context, input, workspace },
    async () =>
      await resyncingAfter(
        workspace.workspaceId,
        async () => await next({ context: { workspace } }),
      ),
  );
});

const visitedOf = async ({ headers, principal }: ORPCContext, requested: string | null) => {
  if (requested !== PUBLIC_DEMO_SLUG) {
    return null;
  }

  if (principal.kind === "visitor_session") {
    return visitorWorkspace(principal.workspaceId);
  }

  if (principal.kind !== "anonymous" && principal.kind !== "user") {
    return null;
  }

  await takeRateLimit(RATE_LIMITS.visitor, { address: rateLimitAddressOf(headers) });
  const workspaceId = await publicDemoWorkspaceId();

  return workspaceId === null ? null : visitorWorkspace(workspaceId);
};

/**
 * `requireWorkspace` for what also `opensToVisitors`: in the public demo, and nowhere else, it
 * answers a caller with no account. Everyone is a visitor there, signed in or not, and so is the
 * copilot that acts for one.
 */
export const allowVisitors = base.middleware(async ({ context, next, procedure }, input) => {
  const serving = servingOf(procedure);

  if (serving?.by !== "allowVisitors") {
    throw misserved(serving);
  }

  refuseCredential(serving.access, context.principal);
  const requested = requestedOf(workspaceInput.safeParse(input));
  let workspace: OpenedWorkspace | null = await visitedOf(context, requested);

  if (workspace === null) {
    const member = await workspaceOf(context, requested);
    assertProcedureAccess(member, serving.access);
    workspace = member;
  }

  const { workspaceId } = workspace;

  return await resyncingAfter(workspaceId, async () => await next({ context: { workspace } }));
});
