/**
 * `agent.threadEvents` streams a copilot thread, so it is served at its own path, with a longer
 * `maxDuration` than the rest of `/api/orpc`: the stream ends before it, and the browser
 * reconnects where it left off.
 */
import { rpcRoute } from "@/orpc/rpc-route";

const handleRequest = rpcRoute({ streamMs: 280_000 });

export { handleRequest as GET, handleRequest as POST };

export const maxDuration = 300;
