/**
 * A copilot thread's events as server-sent events, for the person who started it, signed in with
 * their session cookie (`serveThreadEvents`). A page on another origin is refused, as on the
 * other cookie routes.
 */
import { serveThreadEvents } from "@repo/service/agent/relay";

import { crossOriginBlocked, isCrossOrigin } from "@/orpc/http";

export const GET = async (
  request: Request,
  { params }: RouteContext<"/api/agent/[workspace]/threads/[threadId]/events">,
) => {
  if (isCrossOrigin(request)) {
    return crossOriginBlocked();
  }
  const { threadId, workspace } = await params;
  return serveThreadEvents(request, { thread: threadId, workspace });
};

/** The relay closes itself before this (`RELAY_MAX_MS`), and the browser reconnects. */
export const maxDuration = 300;
