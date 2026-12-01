import { rpcRoute } from "#/orpc/rpc-route.ts";

export const POST = rpcRoute({ streamMs: 280_000 });

export const maxDuration = 300;
