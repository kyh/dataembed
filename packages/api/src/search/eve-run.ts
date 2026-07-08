import { z } from "zod";

const createSessionResponseSchema = z.object({
  sessionId: z.string(),
  continuationToken: z.string().optional(),
});

/**
 * Resolve the origin serving eve's HTTP channel. In dev and on Vercel the
 * Next app proxies /eve/* to the eve service, so the app's own origin
 * works. EVE_ORIGIN overrides for exotic self-hosted topologies.
 */
export const resolveEveOrigin = (headers: Headers): string => {
  const fromEnv = process.env.EVE_ORIGIN;
  if (fromEnv) return fromEnv;

  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!host) return "http://localhost:3000";

  const proto =
    headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
};

/**
 * Kick off a durable webset build: create an eve task-mode session whose
 * message carries the webset id. Returns the eve session id immediately —
 * the run continues durably server-side.
 */
export const startEveRun = async (origin: string, websetId: string): Promise<string> => {
  const secret = process.env.EVE_CHANNEL_SECRET;

  const response = await fetch(`${origin}/eve/v1/session`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(secret ? { authorization: `Bearer ${secret}` } : {}),
    },
    body: JSON.stringify({
      mode: "task",
      message: `Build webset ${websetId}.`,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to start eve session: ${response.status} ${await response.text()}`);
  }

  const parsed = createSessionResponseSchema.parse(await response.json());
  return parsed.sessionId;
};
