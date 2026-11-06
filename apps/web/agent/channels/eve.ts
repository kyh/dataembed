/**
 * eve's HTTP channel (`/eve/v1/*`), open only to copilot agent tokens.
 *
 * The server mints tokens for a person's own threads (`agent.startThread` / `agent.token` in
 * oRPC); eve itself doesn't check who owns a session, so every request is checked here
 * (`admitCopilotRequest`): the token must open the route (session creation only with the
 * server's creation token for the thread named as `operationId`; a session's message or approval,
 * stream, cancel and reset routes only with a token pinned to that session), its person must
 * still be a member of its workspace, and the copilot must be on there, except to cancel a turn
 * or retire a session, which only stop work (a thread deleted while the copilot is off still
 * retires its session).
 *
 * A follow-up message (or approval) posted to a session marks its thread active
 * (`touchCopilotThread`, best effort), so the thread list shows the latest conversation first.
 *
 * There is no development bypass, Vercel OIDC or shared secret: the app is the only client, the
 * agent has no subagents or schedules that call back into the channel, and a fallback would let
 * a request skip the ownership check.
 */
import { admitCopilotRequest } from "@repo/service/agent-tools/copilot-admission";
import { isSessionCreate } from "@repo/service/agent-tools/copilot-auth";
import { touchCopilotThread } from "@repo/service/agent/threads";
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
    const decision = await admitCopilotRequest({
      method: request.method,
      operationId: isSessionCreate(request.method, pathname) ? await operationIdOf(request) : null,
      pathname,
      token: extractBearerToken(request.headers.get("authorization")),
    });
    if (decision.ok) {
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
