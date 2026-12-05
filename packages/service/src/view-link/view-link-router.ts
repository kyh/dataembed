import { rateLimitAddressOf } from "../auth/auth.ts";
import { allowAnyone, os, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import {
  listViewLinks,
  publishViewLink,
  revokeViewLink,
  unlockViewLink,
  viewLinkCookie,
} from "./view-links.ts";

const links = os.viewLinks.use(requireWorkspace);

export const viewLinkRouter = {
  list: links.list.handler(
    async ({ context, input }) => await listViewLinks(context.workspace, input),
  ),
  publish: links.publish.handler(
    async ({ context, input }) => await publishViewLink(context.workspace, input),
  ),
  revoke: links.revoke.handler(
    async ({ context, input }) => await revokeViewLink(context.workspace, input),
  ),
  unlock: os.viewLinks.unlock.use(allowAnyone).handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.viewLinkUnlock, {
      address: rateLimitAddressOf(context.headers),
    });

    const proof = await unlockViewLink(input);

    if (proof !== null) {
      context.resHeaders?.append("Set-Cookie", viewLinkCookie(input.token, proof));
    }

    return { unlocked: proof !== null };
  }),
};
