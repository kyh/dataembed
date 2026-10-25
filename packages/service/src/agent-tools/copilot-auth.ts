/**
 * How the built-in copilot authenticates and whom its tools act for.
 *
 * The browser (and the server, when it starts a thread) talks to eve's `/eve/v1/*` routes with a
 * short-lived agent token (`agent/agent-token.ts`). eve doesn't check who owns a session, so the
 * eve channel calls `authorizeCopilotRequest` on every request:
 * - `POST /eve/v1/session` (create) needs a creation token — one with no session yet (`sid`
 *   null), which only the server mints — whose thread is the request's `operationId`;
 * - `/eve/v1/session/<id>` and everything under it need a token pinned to exactly that session;
 * - every other route (agent inspection, …) is refused.
 *
 * The verified caller becomes the session's principal; `copilotWorkspace` turns it back into the
 * `WorkspaceContext` the copilot's tools run with: the person's own workspace and permissions,
 * recorded as the copilot acting for them.
 */
import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { verifyAgentToken } from "../agent/agent-token";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";

export const COPILOT_AUTHENTICATOR = "dataembed-agent-token";
/** Shown as the actor of every change the copilot makes. */
export const COPILOT_ACTOR_NAME = "Copilot";

const EVE_PREFIX = "/eve/v1";
const SESSION_ROUTE = /^\/eve\/v1\/session\/(?<sessionId>[^/]+)(?:\/.*)?$/u;

/** The parts of an eve request the decision needs. */
export interface CopilotRequest {
  method: string;
  /** `operationId` of a session-create request body, when it has one. */
  operationId: string | null;
  pathname: string;
  /** The bearer token, if any. */
  token: string | null;
}

/** An eve principal (structurally eve's `SessionAuthContext`). */
export interface CopilotPrincipal {
  attributes: Readonly<Record<string, string>>;
  authenticator: string;
  issuer: string;
  principalId: string;
  principalType: "user";
}

export type CopilotDecision =
  | { ok: true; principal: CopilotPrincipal }
  | { message: string; ok: false; status: 401 | 403 };

const refuse = (status: 401 | 403, message: string): CopilotDecision => ({
  message,
  ok: false,
  status,
});

/** The session id a session route names, or null for routes that name none. */
const sessionIdOf = (pathname: string) => {
  const encoded = SESSION_ROUTE.exec(pathname)?.groups?.sessionId;
  if (!encoded) {
    return null;
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
};

/** Whether a request creates a session (the only one whose body the decision reads). */
export const isSessionCreate = (method: string, pathname: string) =>
  method === "POST" && pathname.replace(/\/$/u, "") === `${EVE_PREFIX}/session`;

/** Whether an eve request may proceed, and as whom. */
export const authorizeCopilotRequest = (request: CopilotRequest, now?: Date): CopilotDecision => {
  if (!request.token) {
    return refuse(401, "A copilot token is required.");
  }
  const payload = verifyAgentToken(request.token, now);
  if (!payload) {
    return refuse(401, "The copilot token is invalid or expired.");
  }
  const principal = (attributes: CopilotPrincipal["attributes"]): CopilotDecision => ({
    ok: true,
    principal: {
      attributes,
      authenticator: COPILOT_AUTHENTICATOR,
      issuer: "dataembed",
      principalId: payload.sub,
      principalType: "user",
    },
  });
  if (isSessionCreate(request.method, request.pathname)) {
    if (payload.sid !== null) {
      return refuse(403, "This token belongs to an existing conversation; it can't start one.");
    }
    if (request.operationId !== payload.thread) {
      return refuse(403, "A new conversation must name the token's thread as its operationId.");
    }
    return principal({ organizationId: payload.org, threadId: payload.thread });
  }
  const sessionId = sessionIdOf(request.pathname);
  if (sessionId === null) {
    return refuse(403, "Copilot tokens only open copilot conversations.");
  }
  if (payload.sid === null) {
    return refuse(403, "This token can only start a conversation.");
  }
  if (payload.sid !== sessionId) {
    return refuse(403, "This token is for a different conversation.");
  }
  return principal({ organizationId: payload.org, sessionId, threadId: payload.thread });
};

/**
 * Whether a verified copilot principal still belongs to the workspace its token names. Tokens
 * outlive a membership by up to their lifetime; the eve channel checks this on every request, so
 * a person removed from the workspace loses the copilot at once.
 */
export const copilotPrincipalIsMember = async (principal: {
  attributes: Readonly<Record<string, string>>;
  principalId: string;
}) => {
  const { organizationId } = principal.attributes;
  if (!organizationId) {
    return false;
  }
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId: principal.principalId },
  });
  return membership !== undefined;
};

/** The verified caller of a copilot turn, as eve hands it to tools. */
export interface CopilotCaller {
  attributes: Readonly<Record<string, string | readonly string[]>>;
  authenticator: string;
  principalId: string;
  principalType: string;
}

const callerAttributes = z.object({ organizationId: z.string().min(1), threadId: z.uuid() });

/**
 * The workspace a copilot tool acts in: the caller's organization, with the person's own
 * permissions, recorded as the copilot acting for them. Throws for any caller the copilot
 * channel didn't verify.
 */
export const copilotWorkspace = (caller: CopilotCaller | null): WorkspaceContext => {
  const attributes = callerAttributes.safeParse(caller?.attributes);
  if (
    !caller ||
    caller.authenticator !== COPILOT_AUTHENTICATOR ||
    caller.principalType !== "user" ||
    !attributes.success
  ) {
    throw new Error("This conversation has no verified dataembed user, so it can't use the CRM.");
  }
  return createWorkspaceContext({
    actor: { id: caller.principalId, name: COPILOT_ACTOR_NAME, type: "agent" },
    organizationId: attributes.data.organizationId,
    scopes: "all",
    userId: caller.principalId,
  });
};
