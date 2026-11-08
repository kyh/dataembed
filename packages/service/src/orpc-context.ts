/**
 * The per-request oRPC context: who is calling (`principal`), resolved once from the request's
 * credential. Callers supply headers rather than this reading them, so the same code serves the
 * fetch handlers and the in-process RSC router client, which have no shared request object.
 *
 * @see https://orpc.dev/docs/context
 */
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
 * Who a request comes from. A bearer credential wins over a session cookie: a request with
 * `Authorization: Bearer` is never looked up as a session, so a script's key never inherits a
 * browser's cookie, and a bearer that isn't a valid API key is refused (`rejected`) rather than
 * falling back to the cookie. `copilot` and `oauth` never come from these requests: the MCP
 * server makes them for the agent session or the app its token names (agent tokens and OAuth
 * tokens are for `/api/mcp` only).
 */
export type RequestPrincipal =
  | { kind: "anonymous" }
  | { kind: "api_key"; key: ApiKeyPrincipal }
  | CopilotRequestPrincipal
  | { grant: OAuthPrincipal; kind: "oauth" }
  | { kind: "rejected"; message: string }
  | { kind: "session"; session: Session };

/**
 * Our agent acting for a person in one workspace, in one of its sessions (a copilot thread or a
 * job), with that person's role as it was checked for this request (`agent/session-principal.ts`)
 * and, for a job, the scope of the call that started it.
 */
export interface CopilotRequestPrincipal {
  agentSessionId: string;
  kind: "copilot";
  organizationId: string;
  role: MemberRole;
  /** The scope a job keeps from the call that started it; a thread holds the role's ceiling. */
  scope?: Scope;
  sessionKind: AgentSessionKind;
  userId: string;
}

/**
 * The one call an approval lets through the approvals gate (`agent/approval-requests.ts`): the
 * procedure it holds (`records.delete`), with the input whose hash it stored.
 */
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
   * Pass an already-resolved session to reuse it. RSC callers have usually resolved one via the
   * cached `getSession()` before prefetching; without this they'd pay a second session lookup,
   * because React's cache keys on the function, so a separate `getAuth().api.getSession` call never
   * dedupes with it. `null` means "resolved, and nobody is logged in" — only `undefined` triggers
   * a lookup here.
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
