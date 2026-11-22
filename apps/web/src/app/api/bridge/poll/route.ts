export { servePoll as POST } from "@repo/service/bridge/bridge-endpoints";

/** Above the poll's hold (`BRIDGE_POLL_HOLD_MS`), so a poll answers on its own. */
export const maxDuration = 60;
