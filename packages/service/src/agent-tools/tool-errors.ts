import { outcomeUnknownData } from "@repo/contract/record/record-schema";
import { ORPCError } from "@orpc/server";

/**
 * What an agent is told when a tool fails. Service errors (`ORPCError`) carry messages written
 * for callers — a missing record, an invalid value, a missing scope — and pass through; anything
 * else is a fault whose details stay in the server log.
 */
export const agentToolErrorMessage = (toolName: string, cause: unknown) => {
  if (cause instanceof ORPCError) {
    // A write whose outcome couldn't be confirmed: every record it touched, to check first.
    const outcomeUnknown =
      cause.code === "OUTCOME_UNKNOWN" ? outcomeUnknownData.safeParse(cause.data) : null;
    return outcomeUnknown?.success
      ? `${cause.message} (OUTCOME_UNKNOWN; recordIds: ${JSON.stringify(outcomeUnknown.data.recordIds)})`
      : cause.message;
  }
  console.error(`[agent-tools] ${toolName} failed`, cause);
  return `${toolName} failed unexpectedly. Try again, or tell the person it isn't working.`;
};
