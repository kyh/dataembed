import { rpcRoute } from "#/orpc/rpc-route.ts";

export const POST = rpcRoute({ streamMs: 80_000 });

/**
 * A record write can run about 35 s at worst (its source transaction at the default statement
 * timeout, logging its activity, the read-back): leave room for it.
 */
export const maxDuration = 90;
