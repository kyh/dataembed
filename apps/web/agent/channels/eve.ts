// No development bypass, Vercel OIDC or shared secret: the app is the only client, and a fallback
// would let a request skip the session check.
import { admitEveRequest, isSessionCreate } from "@repo/service/agent/eve-admission";
import type { AuthFn } from "eve/channels/auth";
import {
  extractBearerToken,
  ForbiddenError,
  UnauthenticatedError,
  withAuthChallenges,
} from "eve/channels/auth";
import { defaultEveAuth, eveChannel } from "eve/channels/eve";
import { z } from "zod";

const createBody = z.object({ operationId: z.string() });

/** Read from a clone, so eve still reads the body. */
const operationIdOf = async (request: Request) => {
  try {
    const parsed = createBody.safeParse(await request.clone().json());
    return parsed.success ? parsed.data.operationId : null;
  } catch {
    return null;
  }
};

const appToken: AuthFn<Request> = withAuthChallenges(
  async (request) => {
    const { pathname } = new URL(request.url);
    const admission = await admitEveRequest({
      method: request.method,
      operationId: isSessionCreate(request.method, pathname) ? await operationIdOf(request) : null,
      pathname,
      token: extractBearerToken(request.headers.get("authorization")),
    });
    if (admission.ok) {
      return admission.principal;
    }
    if (admission.status === 401) {
      throw new UnauthenticatedError({ message: admission.message });
    }
    throw new ForbiddenError({ message: admission.message });
  },
  [{ scheme: "Bearer" }],
);

export default eveChannel({
  auth: appToken,
  // A session's history is only ever the app's (`sessionOpening`): a request can't bring its own.
  onMessage: async (ctx) => {
    const auth = defaultEveAuth(ctx);
    if (ctx.eve.sessionId !== undefined) {
      return { auth };
    }
    const { sessionOpening } = await import("@repo/service/agent/eve-agent");
    return { auth, ...(await sessionOpening(auth)) };
  },
});
