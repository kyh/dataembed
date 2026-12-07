import { os, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import { createBridge, listBridges, pairBridge, revokeBridge } from "./bridges.ts";

const bridges = os.bridges.use(requireWorkspace);

export const bridgeRouter = {
  create: bridges.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.bridgePairing, { person: context.workspace.userId });

    return await createBridge(context.workspace, input);
  }),
  list: bridges.list.handler(async ({ context }) => await listBridges(context.workspace)),
  pair: bridges.pair.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.bridgePairing, { person: context.workspace.userId });

    return await pairBridge(context.workspace, input);
  }),
  revoke: bridges.revoke.handler(
    async ({ context, input }) => await revokeBridge(context.workspace, input.bridge),
  ),
};
