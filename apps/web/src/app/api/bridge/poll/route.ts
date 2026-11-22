import { servePoll } from "@repo/service/bridge/bridge-endpoints";

export const POST = servePoll;

/** Above the poll's hold (`BRIDGE_POLL_HOLD_MS`), so a poll answers on its own. */
export const maxDuration = 60;
