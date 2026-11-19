import { rpcRoute } from "@/orpc/rpc-route";

const handleRequest = rpcRoute({ streamMs: 280_000 });

export { handleRequest as GET, handleRequest as POST };

export const maxDuration = 300;
