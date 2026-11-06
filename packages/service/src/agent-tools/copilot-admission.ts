/**
 * Whether the eve channel (`apps/web/agent/channels/eve.ts`) lets a copilot request through, and
 * as whom. Every request must pass, in order:
 * - `authorizeCopilotRequest`: the token opens this route (a creation token creates its own
 *   thread's session; a session token reaches only its own session's routes the app uses);
 * - `copilotPrincipalIsMember`: the token's person still belongs to its workspace, unbanned, so
 *   someone removed from it loses the copilot at once rather than when their token expires;
 * - `copilotIsOn`, for a request that starts or continues work (creating a session, a message or
 *   an approval, the event stream): oRPC refuses `agent.token` and `agent.startThread` while the
 *   copilot is off, and this refuses a token minted before it was turned off.
 *
 * Cancelling a turn and retiring a session (`isSessionStop`) only stop work, so they stay open
 * while the copilot is off: deleting a thread then (`agent.deleteThread` stays open) still
 * retires its eve session, which nothing could retry once the thread row is gone.
 */
import { COPILOT_OFF_MESSAGE, copilotIsOn } from "../routers/agent-router";
import { NO_LONGER_A_MEMBER_MESSAGE } from "../workspace/resolve-workspace";
import type { CopilotDecision, CopilotRequest } from "./copilot-auth";
import {
  authorizeCopilotRequest,
  copilotPrincipalIsMember,
  copilotSubject,
  isSessionStop,
} from "./copilot-auth";

export const admitCopilotRequest = async (request: CopilotRequest): Promise<CopilotDecision> => {
  const decision = authorizeCopilotRequest(request);
  if (!decision.ok) {
    return decision;
  }
  const subject = copilotSubject(decision.principal);
  if (subject === null || !(await copilotPrincipalIsMember(decision.principal))) {
    return { message: NO_LONGER_A_MEMBER_MESSAGE, ok: false, status: 403 };
  }
  if (
    !isSessionStop(request.method, request.pathname) &&
    !(await copilotIsOn(subject.organizationId))
  ) {
    return { message: COPILOT_OFF_MESSAGE, ok: false, status: 403 };
  }
  return decision;
};
