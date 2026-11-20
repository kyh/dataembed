import { rpcRoute } from "@/orpc/rpc-route";

export const POST = rpcRoute({ streamMs: 280_000 });

export const maxDuration = 300;
