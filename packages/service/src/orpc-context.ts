import type { CredentialKind, Scope } from "@repo/contract/access";
import { CREDENTIAL_KINDS } from "@repo/contract/access";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";

import type { ApiKeyPrincipal } from "./api-key/api-key-auth.ts";
import { authenticateApiKey, bearerToken, isApiKeyToken } from "./api-key/api-key-auth.ts";
import type { Session } from "./auth/auth.ts";
import { getAuth } from "./auth/auth.ts";
import type { ConnectedAppPrincipal } from "./connected-app/connected-app-auth.ts";
import { isOAuthToken } from "./connected-app/connected-app-auth.ts";

/**
 * A bearer credential wins over a session cookie and never falls back to it, so a script's key
 * never inherits a browser's cookie. `connected_app` comes only from the MCP server;
 * `agent_session` only from an eve tool call (`agent/session-principal.ts`, via
 * `agent/eve-agent.ts`) or an approval's replay. `user` is a person signed in. `visitor_session` is
 * a public demo visitor's copilot, from an eve tool call too: a visitor, and no credential, so it
 * reaches only what opens to visitors.
 */
export type RequestPrincipal =
  | { kind: "anonymous" }
  | { kind: "api_key"; key: ApiKeyPrincipal }
  | AgentRequestPrincipal
  | { grant: ConnectedAppPrincipal; kind: "connected_app" }
  | { kind: "rejected"; message: string }
  | { kind: "user"; session: Session }
  | VisitorSessionPrincipal;

/** A bearer credential acting for a person: what MCP serves and what an approval holds. */
export type CredentialPrincipal = Extract<RequestPrincipal, { kind: CredentialKind }>;

export const isCredential = (principal: RequestPrincipal): principal is CredentialPrincipal =>
  CREDENTIAL_KINDS.some((kind) => kind === principal.kind);

export interface AgentRequestPrincipal {
  agentSessionId: string;
  kind: "agent_session";
  workspaceId: string;
  role: MemberRole;
  /** The scope a job keeps from the call that started it; null for a thread: the role's ceiling. */
  scope: Scope | null;
  sessionKind: AgentSessionKind;
  userId: string;
}

export interface VisitorSessionPrincipal {
  agentSessionId: string;
  kind: "visitor_session";
  workspaceId: string;
}

interface ApprovedCall {
  id: string;
  inputHash: string;
  procedure: string;
}

export interface ORPCContext {
  /** Set only by an approved change as it runs (`approval/approvals.ts`), never from a request. */
  approval?: ApprovedCall;
  headers: Headers;
  principal: RequestPrincipal;
  /** The response's headers, on the web app's HTTP handlers only: what a procedure adds goes out. */
  resHeaders?: Headers;
}

const NOT_AN_API_KEY = `Authenticate with a dataembed API key: Authorization: Bearer de_… (create one in ${AI_SETTINGS_LOCATION}).`;

const notForThisApi = (token: string) =>
  `This ${token} is for the MCP server (/mcp) only. This API takes a dataembed API key: Authorization: Bearer de_… (create one in ${AI_SETTINGS_LOCATION}).`;

const bearerPrincipal = async (token: string) => {
  if (isOAuthToken(token)) {
    return {
      kind: "rejected",
      message: notForThisApi("OAuth access token"),
    } satisfies RequestPrincipal;
  }

  if (!isApiKeyToken(token)) {
    return { kind: "rejected", message: NOT_AN_API_KEY } satisfies RequestPrincipal;
  }

  const result = await authenticateApiKey(token);

  return (
    result.ok ? { key: result.key, kind: "api_key" } : { kind: "rejected", message: result.message }
  ) satisfies RequestPrincipal;
};

export const createORPCContext = async (opts: {
  headers: Headers;
  /**
   * Reuses a resolved session: React's cache keys on the function, so a separate `getSession` call
   * never dedupes with it. `null` means resolved with nobody signed in; only `undefined` looks up.
   */
  session?: Session | null;
}) => {
  const token = bearerToken(opts.headers);
  let principal: RequestPrincipal;

  if (token !== null && token !== "") {
    principal = await bearerPrincipal(token);
  } else {
    const session =
      opts.session === undefined
        ? await getAuth().api.getSession({ headers: opts.headers })
        : opts.session;

    principal = session ? { kind: "user", session } : { kind: "anonymous" };
  }

  return { headers: opts.headers, principal };
};
