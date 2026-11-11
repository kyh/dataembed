// Callers supply headers rather than this reading them: the fetch handlers and the in-process RSC
// router client share no request object.
import type { Scope } from "@repo/contract/access";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import { isAgentToken } from "./agent/agent-token";
import type { ApiKeyPrincipal } from "./api-keys/api-key-auth";
import { authenticateApiKey, bearerToken, isApiKeyToken } from "./api-keys/api-key-auth";
import type { Session } from "./auth/auth";
import { getAuth } from "./auth/auth";
import type { OAuthPrincipal } from "./oauth/oauth-auth";
import { isOAuthToken } from "./oauth/oauth-auth";

/**
 * A bearer credential wins over a session cookie and never falls back to it, so a script's key
 * never inherits a browser's cookie. `agent` and `oauth` come only from the MCP server.
 */
export type RequestPrincipal =
  | { kind: "anonymous" }
  | { kind: "api_key"; key: ApiKeyPrincipal }
  | AgentRequestPrincipal
  | { grant: OAuthPrincipal; kind: "oauth" }
  | { kind: "rejected"; message: string }
  | { kind: "session"; session: Session };

/** A bearer credential acting for a person: what MCP serves and what an approval holds. */
export type CredentialPrincipal = Extract<
  RequestPrincipal,
  { kind: "agent" | "api_key" | "oauth" }
>;

/** Exhaustive, so a new bearer kind can't compile past the approval hold. */
export const isCredential = (principal: RequestPrincipal): principal is CredentialPrincipal => {
  switch (principal.kind) {
    case "agent":
    case "api_key":
    case "oauth": {
      return true;
    }
    case "anonymous":
    case "rejected":
    case "session": {
      return false;
    }
    default: {
      throw principal satisfies never;
    }
  }
};

export interface AgentRequestPrincipal {
  agentSessionId: string;
  kind: "agent";
  organizationId: string;
  role: MemberRole;
  /** The scope a job keeps from the call that started it; a thread holds the role's ceiling. */
  scope?: Scope;
  sessionKind: AgentSessionKind;
  userId: string;
}

export interface ApprovedCall {
  id: string;
  inputHash: string;
  procedure: string;
}

export interface ORPCContext {
  /** Set only by an approved change as it runs (`agent/approvals.ts`), never from a request. */
  approval?: ApprovedCall;
  headers: Headers;
  principal: RequestPrincipal;
}

const NOT_AN_API_KEY = `Authenticate with a dataembed API key: Authorization: Bearer de_… (create one in ${AI_SETTINGS_LOCATION}).`;

const notForThisApi = (token: string) =>
  `This ${token} is for the MCP server (/api/mcp) only. This API takes a dataembed API key: Authorization: Bearer de_… (create one in ${AI_SETTINGS_LOCATION}).`;

const bearerPrincipal = async (token: string): Promise<RequestPrincipal> => {
  if (isOAuthToken(token)) {
    return { kind: "rejected", message: notForThisApi("OAuth access token") };
  }
  if (isAgentToken(token)) {
    return { kind: "rejected", message: notForThisApi("agent token") };
  }
  if (!isApiKeyToken(token)) {
    return { kind: "rejected", message: NOT_AN_API_KEY };
  }
  const result = await authenticateApiKey(token);
  return result.ok
    ? { key: result.key, kind: "api_key" }
    : { kind: "rejected", message: result.message };
};

export const createORPCContext = async (opts: {
  headers: Headers;
  /**
   * Reuses a resolved session: React's cache keys on the function, so a separate `getSession` call
   * never dedupes with it. `null` means resolved with nobody signed in; only `undefined` looks up.
   */
  session?: Session | null;
}): Promise<ORPCContext> => {
  const token = bearerToken(opts.headers);
  let principal: RequestPrincipal;
  if (token) {
    principal = await bearerPrincipal(token);
  } else {
    const session =
      opts.session === undefined
        ? await getAuth().api.getSession({ headers: opts.headers })
        : opts.session;
    principal = session ? { kind: "session", session } : { kind: "anonymous" };
  }
  return { headers: opts.headers, principal };
};
