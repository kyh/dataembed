import { rpcRoute } from "@/orpc/rpc-route";

const handleRequest = rpcRoute({ streamMs: 80_000 });

export { handleRequest as GET, handleRequest as POST };

/**
 * A record write can run about 35 s at worst (its source transaction at the default statement
 * timeout, logging its activity, the read-back): leave room for it.
 */
export const maxDuration = 90;
