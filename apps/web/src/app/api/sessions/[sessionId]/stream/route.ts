import { eq } from "drizzle-orm";

import { auth } from "@repo/api/auth/auth";
import { resolveEveOrigin } from "@repo/api/search/eve-run";
import { assertRowAccess } from "@repo/api/search/search-access";
import { db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Authenticated proxy for the eve session event stream (NDJSON). The eve
 * channel only trusts server principals (OIDC / shared secret), so the
 * browser connects here instead; access is gated by the same rule as the
 * oRPC procedures. The client treats each event as a doorbell to refetch
 * getSession — the stream carries no webset data itself.
 */
export const GET = async (
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) => {
  const { sessionId } = await params;

  let eveSessionId: string | null;
  try {
    const authSession = await auth.api.getSession({ headers: request.headers });
    const session = assertRowAccess(
      await db.query.searchSessions.findFirst({ where: eq(searchSessions.id, sessionId) }),
      authSession?.user?.id ?? null,
    );
    ({ eveSessionId } = session);
  } catch {
    return new Response(null, { status: 404 });
  }

  if (!eveSessionId) {
    return new Response(null, { status: 404 });
  }

  // Forward the reconnect cursor so clients can resume without replaying
  // events they already consumed.
  const startIndex = new URL(request.url).searchParams.get("startIndex");
  const upstreamUrl = new URL(
    `${resolveEveOrigin(request.headers)}/eve/v1/session/${eveSessionId}/stream`,
  );
  if (startIndex) {
    upstreamUrl.searchParams.set("startIndex", startIndex);
  }

  const secret = process.env.EVE_CHANNEL_SECRET;
  const upstream = await fetch(upstreamUrl, {
    headers: secret ? { authorization: `Bearer ${secret}` } : {},
    // Client disconnect propagates upstream so eve stops streaming.
    signal: request.signal,
  });

  if (!upstream.ok || !upstream.body) {
    return new Response(null, { status: 502 });
  }

  return new Response(upstream.body, {
    headers: {
      "cache-control": "no-cache, no-transform",
      "content-type": "application/x-ndjson; charset=utf-8",
    },
  });
};
