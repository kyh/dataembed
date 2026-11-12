// eve doesn't check who owns a session, so its channel admits a request only with the app's token
// for that very session (`eve-token.ts`), and a request that acts only while the session and its
// person still may (`agentSessionPrincipal`). Stopping one (cancel, end) needs only the token: a
// removed member's session and a deleted thread's must still retire.
import { z } from "zod";

import { agentSessionPrincipal } from "./session-principal";
import type { EveTokenSubject } from "./eve-token";
import { eveOperationId, verifyEveToken } from "./eve-token";

const ISSUER = "dataembed";

const CREATE_ROUTE = /^\/eve\/v1\/session\/?$/u;
const SESSION_ROUTE = /^\/eve\/v1\/session\/(?<sessionId>[^/]+)(?<action>\/[a-z]+)?\/?$/u;

/** What follows a session's id, by method; every other route (info, clear, compact) is refused. */
const SESSION_ACTIONS: ReadonlyMap<string, { kind: "act" | "stop"; method: string }> = new Map([
  ["", { kind: "act", method: "POST" }],
  ["/stream", { kind: "act", method: "GET" }],
  ["/cancel", { kind: "stop", method: "POST" }],
  ["/end", { kind: "stop", method: "POST" }],
]);

type EveRoute =
  | { kind: "create" }
  | { eveSessionId: string; kind: "act" | "stop" }
  | { kind: "refused" };

const routeOf = (method: string, pathname: string): EveRoute => {
  if (method === "POST" && CREATE_ROUTE.test(pathname)) {
    return { kind: "create" };
  }
  const groups = SESSION_ROUTE.exec(pathname)?.groups;
  const action = SESSION_ACTIONS.get(groups?.action ?? "");
  if (!groups?.sessionId || action?.method !== method) {
    return { kind: "refused" };
  }
  try {
    return { eveSessionId: decodeURIComponent(groups.sessionId), kind: action.kind };
  } catch {
    return { kind: "refused" };
  }
};

/** Whether a request creates a session: the only one whose body (`operationId`) is read. */
export const isSessionCreate = (method: string, pathname: string) =>
  routeOf(method, pathname).kind === "create";

export interface EveRequest {
  method: string;
  /** A session-create body's `operationId`, when it has one. */
  operationId: string | null;
  pathname: string;
  token: string | null;
}

const callerAttributesSchema = z.object({
  agentSessionId: z.uuid(),
  eveSessionNumber: z.coerce.number().int().positive(),
  model: z.string().min(1),
  organizationId: z.string().min(1),
});

/** eve's `SessionAuthContext`, by structure: the session's caller, as tools read it. */
export interface EvePrincipal {
  /** eve keeps only strings. */
  attributes: Record<keyof z.input<typeof callerAttributesSchema>, string>;
  authenticator: typeof ISSUER;
  issuer: typeof ISSUER;
  principalId: string;
  principalType: "user";
  subject: string;
}

export type EveAdmission =
  | { ok: true; principal: EvePrincipal }
  | { message: string; ok: false; status: 401 | 403 };

const refuse = (status: 401 | 403, message: string): EveAdmission => ({
  message,
  ok: false,
  status,
});

/** Why the token can't open this route, or null when it can. */
const routeRefusal = (
  route: EveRoute,
  token: Pick<EveTokenSubject, "agentSessionId" | "eveSessionId" | "eveSessionNumber">,
  operationId: string | null,
) => {
  switch (route.kind) {
    case "refused": {
      return "Agent tokens open only their own session's messages, stream, cancel and end.";
    }
    case "create": {
      if (token.eveSessionId !== null) {
        return "This token is for a session that exists; it can't start one.";
      }
      return operationId === eveOperationId(token.agentSessionId, token.eveSessionNumber)
        ? null
        : "A new session must name the token's agent session and number as its operationId.";
    }
    case "act":
    case "stop": {
      if (token.eveSessionId === null) {
        return "This token can only start a session.";
      }
      return token.eveSessionId === route.eveSessionId
        ? null
        : "This token is for a different session.";
    }
    default: {
      throw route satisfies never;
    }
  }
};

export const admitEveRequest = async (request: EveRequest): Promise<EveAdmission> => {
  if (request.token === null) {
    return refuse(401, "An agent token is required.");
  }
  const verified = await verifyEveToken(request.token);
  if (!verified.ok) {
    return refuse(401, verified.message);
  }
  const { subject } = verified;
  const route = routeOf(request.method, request.pathname);
  const refusal = routeRefusal(route, subject, request.operationId);
  if (refusal !== null) {
    return refuse(403, refusal);
  }
  if (route.kind !== "stop") {
    const acting = await agentSessionPrincipal(
      subject.agentSessionId,
      subject.organizationId,
      subject.userId,
    );
    if (!acting.ok) {
      return refuse(403, acting.message);
    }
  }
  return {
    ok: true,
    principal: {
      attributes: {
        agentSessionId: subject.agentSessionId,
        eveSessionNumber: String(subject.eveSessionNumber),
        model: subject.model,
        organizationId: subject.organizationId,
      },
      authenticator: ISSUER,
      issuer: ISSUER,
      principalId: subject.userId,
      principalType: "user",
      subject: subject.userId,
    },
  };
};

/**
 * The caller of an eve session as admitted here: eve hands it back with its attributes widened to
 * strings, so it is parsed again. Every session was admitted, so a miss is a bug, not a refusal.
 */
export const eveCallerOf = (
  auth: { attributes: unknown; principalId: string } | null | undefined,
) => {
  if (!auth) {
    throw new Error("This eve session has no caller: the channel admits none without a token.");
  }
  return { ...callerAttributesSchema.parse(auth.attributes), userId: auth.principalId };
};
