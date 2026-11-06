/**
 * eve's HTTP channel (`/eve/v1/*`), open only to copilot agent tokens.
 *
 * The server mints tokens for a person's own threads (`agent.startThread` / `agent.token` in
 * oRPC); eve itself doesn't check who owns a session, so every request is checked here:
 * - `authorizeCopilotRequest`: session creation only with the server's creation token for the
 *   thread named as `operationId`, and with a token pinned to a session only that session's
 *   message (or approval), stream, cancel and reset routes; nothing else;
 * - `copilotPrincipalIsMember`: the token's person must still belong to its workspace, unbanned,
 *   so someone removed from it loses the copilot at once rather than when their token expires;
 * - `copilotIsOn`: the workspace must still have the copilot on (oRPC refuses `agent.token` and
 *   `agent.startThread` while it is off; this refuses a token minted before it was turned off).
 *
 * A follow-up message (or approval) posted to a session marks its thread active
 * (`touchCopilotThread`, best effort), so the thread list shows the latest conversation first.
 *
 * There is no development bypass, Vercel OIDC or shared secret: the app is the only client, the
 * agent has no subagents or schedules that call back into the channel, and a fallback would let
 * a request skip the ownership check.
 */
import {
  authorizeCopilotRequest,
  copilotPrincipalIsMember,
  copilotSubject,
  isSessionCreate,
} from "@repo/service/agent-tools/copilot-auth";
import { touchCopilotThread } from "@repo/service/agent/threads";
import { COPILOT_OFF_MESSAGE, copilotIsOn } from "@repo/service/routers/agent-router";
import { NO_LONGER_A_MEMBER_MESSAGE } from "@repo/service/workspace/resolve-workspace";
import type { AuthFn } from "eve/channels/auth";
import {
  extractBearerToken,
  ForbiddenError,
  UnauthenticatedError,
  withAuthChallenges,
} from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";
import { z } from "zod";

const createBody = z.object({ operationId: z.string() });

/** `POST /eve/v1/session/<id>`: a message (or approval) sent to an existing conversation. */
const SESSION_MESSAGE_ROUTE = /^\/eve\/v1\/session\/[^/]+\/?$/u;

const isSessionMessage = (method: string, pathname: string) =>
  method === "POST" && SESSION_MESSAGE_ROUTE.test(pathname);

/** The `operationId` of a session-create body, read from a clone so eve can still read it. */
const operationIdOf = async (request: Request) => {
  try {
    const parsed = createBody.safeParse(await request.clone().json());
    return parsed.success ? parsed.data.operationId : null;
  } catch {
    return null;
  }
};

const agentToken: AuthFn<Request> = withAuthChallenges(
  async (request) => {
    const { pathname } = new URL(request.url);
    const decision = authorizeCopilotRequest({
      method: request.method,
      operationId: isSessionCreate(request.method, pathname) ? await operationIdOf(request) : null,
      pathname,
      token: extractBearerToken(request.headers.get("authorization")),
    });
    if (decision.ok) {
      const subject = copilotSubject(decision.principal);
      if (subject === null || !(await copilotPrincipalIsMember(decision.principal))) {
        throw new ForbiddenError({ message: NO_LONGER_A_MEMBER_MESSAGE });
      }
      if (!(await copilotIsOn(subject.organizationId))) {
        throw new ForbiddenError({ message: COPILOT_OFF_MESSAGE });
      }
      if (isSessionMessage(request.method, pathname)) {
        await touchCopilotThread(decision.principal);
      }
      return decision.principal;
    }
    if (decision.status === 401) {
      throw new UnauthenticatedError({ message: decision.message });
    }
    throw new ForbiddenError({ message: decision.message });
  },
  [{ scheme: "Bearer" }],
);

export default eveChannel({ auth: agentToken });
