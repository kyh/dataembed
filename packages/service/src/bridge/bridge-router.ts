import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { createBridge, listBridges, pairBridge, revokeBridge } from "./bridges";

const bridges = os.bridges.use(requireWorkspace);

export const bridgesRouter = {
  create: bridges.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.bridgePairing, context.workspace.userId);

    return await createBridge(context.workspace, input);
  }),
  list: bridges.list.handler(({ context }) => listBridges(context.workspace)),
  pair: bridges.pair.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.bridgePairing, context.workspace.userId);

    return await pairBridge(context.workspace, input.bridge);
  }),
  revoke: bridges.revoke.handler(({ context, input }) =>
    revokeBridge(context.workspace, input.bridge),
  ),
};
