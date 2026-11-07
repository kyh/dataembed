/**
 * How the built-in copilot authenticates and whom its tools act for.
 *
 * The browser (and the server, when it starts a thread) talks to eve's `/eve/v1/*` routes with a
 * short-lived agent token (`agent/agent-token.ts`). eve doesn't check who owns a session, so the
 * eve channel calls `authorizeCopilotRequest` on every request:
 * - `POST /eve/v1/session` (create) needs a creation token — one with no session yet (`sid`
 *   null), which only the server mints — whose thread is the request's `operationId`;
 * - a session's routes need a token pinned to exactly that session, which reaches only the ones
 *   the app uses: a message or an approval (`POST /eve/v1/session/<id>`), the event stream
 *   (`GET …/stream`), cancelling the turn (`POST …/cancel`) and retiring the session
 *   (`POST …/reset`);
 * - every other route is refused: agent inspection, and a session's `compact` and `clear`. eve
 *   compacts with the session's model selection, which for a workspace's own key is only a
 *   placeholder id (`copilot-model.ts`) that would send the transcript through the deployment's
 *   AI Gateway.
 *
 * The verified caller becomes the session's principal; `copilotPrincipal` turns it back into the
 * router principal the copilot's tools call with: the person in their own workspace, whose role
 * and standing the router reads afresh on every call (`resolve-workspace.ts`), recorded as the
 * copilot acting for them.
 */
import type { BundledId } from "@repo/bundled-plugins/manifests";
import { z } from "zod";

import { verifyAgentToken } from "../agent/agent-token";
import type { CopilotRequestPrincipal } from "../orpc-context";
import { isPluginEnabled } from "../plugins/installation-store";
import { personHasStanding } from "../workspace/membership";

export const COPILOT_AUTHENTICATOR = "dataembed-agent-token";
/** Shown as the actor of every change the copilot makes. */
export const COPILOT_ACTOR_NAME = "Copilot";

/** The plugin that is the copilot's UI: turning it off closes the copilot for the workspace. */
const COPILOT_PLUGIN: BundledId = "copilot";

export const COPILOT_OFF_MESSAGE = "The copilot is turned off in this workspace.";

/** Whether the workspace has the copilot on (the plugin's own on/off; readiness aside). */
export const copilotIsOn = (organizationId: string) =>
  isPluginEnabled(organizationId, COPILOT_PLUGIN);

const EVE_PREFIX = "/eve/v1";
const SESSION_ROUTE = /^\/eve\/v1\/session\/(?<sessionId>[^/]+)(?<action>\/.*)?$/u;

/** The session routes a session token may use: what follows the session id, and its method. */
const SESSION_ACTIONS = new Map([
  ["", "POST"],
  ["/", "POST"],
  ["/cancel", "POST"],
  ["/reset", "POST"],
  ["/stream", "GET"],
]);

/** The session routes that only stop work: cancelling the turn, and retiring the session. */
const STOPPING_ACTIONS = new Set(["/cancel", "/reset"]);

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
interface CopilotPrincipal {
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

/** The session a session route names and what follows its id, or null for other routes. */
const sessionRouteOf = (pathname: string) => {
  const groups = SESSION_ROUTE.exec(pathname)?.groups;
  if (!groups?.sessionId) {
    return null;
  }
  try {
    return { action: groups.action ?? "", sessionId: decodeURIComponent(groups.sessionId) };
  } catch {
    return null;
  }
};

/** Whether a request creates a session (the only one whose body the decision reads). */
export const isSessionCreate = (method: string, pathname: string) =>
  method === "POST" && pathname.replace(/\/$/u, "") === `${EVE_PREFIX}/session`;

/** Whether a request only stops a session's work: cancels its turn, or retires the session. */
export const isSessionStop = (method: string, pathname: string) => {
  const route = sessionRouteOf(pathname);
  return method === "POST" && route !== null && STOPPING_ACTIONS.has(route.action);
};

/** Whether an eve request may proceed, and as whom. */
export const authorizeCopilotRequest = (request: CopilotRequest): CopilotDecision => {
  if (!request.token) {
    return refuse(401, "A copilot token is required.");
  }
  const payload = verifyAgentToken(request.token);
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
  const route = sessionRouteOf(request.pathname);
  if (route === null) {
    return refuse(403, "Copilot tokens only open copilot conversations.");
  }
  if (payload.sid === null) {
    return refuse(403, "This token can only start a conversation.");
  }
  if (payload.sid !== route.sessionId) {
    return refuse(403, "This token is for a different conversation.");
  }
  if (SESSION_ACTIONS.get(route.action) !== request.method) {
    return refuse(403, "Copilot tokens can't use this conversation route.");
  }
  return principal({
    organizationId: payload.org,
    sessionId: route.sessionId,
    threadId: payload.thread,
  });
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
 * Whom a verified copilot principal acts for: the person, the workspace and the thread its token
 * names. Null for attributes `authorizeCopilotRequest` doesn't set.
 */
export const copilotSubject = ({
  attributes,
  principalId,
}: Pick<CopilotCaller, "attributes" | "principalId">) => {
  const parsed = callerAttributes.safeParse(attributes);
  return parsed.success ? { ...parsed.data, userId: principalId } : null;
};

/**
 * Whether a verified copilot principal may still act in the workspace its token names: still a
 * member, and not banned. Tokens outlive a membership by up to their lifetime; the eve channel
 * checks this on every request, so a person removed from the workspace, or banned, loses the
 * copilot at once.
 */
export const copilotPrincipalIsMember = async (
  principal: Pick<CopilotCaller, "attributes" | "principalId">,
) => {
  const subject = copilotSubject(principal);
  return subject !== null && (await personHasStanding(subject.organizationId, subject.userId));
};

/**
 * The principal a copilot call acts as: the person in the workspace the verified caller names.
 * Throws for any caller the copilot channel didn't verify.
 */
export const copilotPrincipal = (caller: CopilotCaller | null): CopilotRequestPrincipal => {
  const subject =
    caller?.authenticator === COPILOT_AUTHENTICATOR && caller.principalType === "user"
      ? copilotSubject(caller)
      : null;
  if (subject === null) {
    throw new Error("This conversation has no verified dataembed user, so it can't use the CRM.");
  }
  return { kind: "copilot", organizationId: subject.organizationId, userId: subject.userId };
};
