import { z } from "zod";

import { env } from "../env";

const createSessionResponseSchema = z.object({
  continuationToken: z.string().optional(),
  sessionId: z.string(),
});

/**
 * Resolve the origin serving eve's HTTP channel. The Next app proxies
 * /eve/* to the eve service, so the app's own origin works. EVE_ORIGIN
 * overrides for exotic self-hosted topologies. Forwarded-host headers are
 * client-controlled outside Vercel, so they are only trusted there.
 */
export const resolveEveOrigin = (headers: Headers): string => {
  if (env.EVE_ORIGIN) {
    return env.EVE_ORIGIN;
  }

  if (process.env.VERCEL) {
    const host = headers.get("x-forwarded-host") ?? headers.get("host");
    if (host) {
      const proto = headers.get("x-forwarded-proto") ?? "https";
      return `${proto}://${host}`;
    }
  }

  return `http://localhost:${process.env.PORT ?? "3000"}`;
};

/**
 * Kick off a durable webset build: create an eve task-mode session whose
 * message carries the webset id. Returns the eve session id immediately —
 * the run continues durably server-side.
 */
export const startEveRun = async (origin: string, websetId: string): Promise<string> => {
  const secret = env.EVE_CHANNEL_SECRET;

  const headers = new Headers({ "content-type": "application/json" });
  if (secret) {
    headers.set("authorization", `Bearer ${secret}`);
  }

  const response = await fetch(`${origin}/eve/v1/session`, {
    body: JSON.stringify({
      message: `Build webset ${websetId}.`,
      mode: "task",
    }),
    headers,
    method: "POST",
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`Failed to start eve session: ${response.status} ${await response.text()}`);
  }

  const parsed = createSessionResponseSchema.parse(await response.json());
  return parsed.sessionId;
};
