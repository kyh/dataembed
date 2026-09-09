import { timingSafeEqual } from "node:crypto";

import { eveChannel } from "eve/channels/eve";
import type { AuthFn } from "eve/channels/auth";
import { extractBearerToken, localDev, vercelOidc } from "eve/channels/auth";

/**
 * Only the dataembed server talks to eve (the browser polls oRPC instead):
 * - vercelOidc: same-project server calls on Vercel deployments
 * - localDev: `next dev` / `eve dev`
 * - shared secret: self-hosted deployments set EVE_CHANNEL_SECRET on both
 *   sides; the oRPC startRun mutation sends it as a bearer token.
 */
const sharedSecret: AuthFn<Request> = (request) => {
  const secret = process.env.EVE_CHANNEL_SECRET;
  if (!secret) {
    return null;
  }

  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) {
    return null;
  }

  const tokenBuffer = Buffer.from(token);
  const secretBuffer = Buffer.from(secret);
  if (tokenBuffer.length !== secretBuffer.length) {
    return null;
  }
  if (!timingSafeEqual(tokenBuffer, secretBuffer)) {
    return null;
  }

  return {
    attributes: {},
    authenticator: "shared-secret",
    principalId: "dataembed-server",
    principalType: "service",
  };
};

export default eveChannel({
  auth: [vercelOidc(), localDev(), sharedSecret],
});
