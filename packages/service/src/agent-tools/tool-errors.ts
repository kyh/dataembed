import { ORPCError } from "@orpc/server";

/**
 * What an agent is told when a tool fails. Service errors (`ORPCError`) carry messages written
 * for callers — a missing record, an invalid value, a missing scope — and pass through; anything
 * else is a fault whose details stay in the server log.
 */
export const agentToolErrorMessage = (toolName: string, cause: unknown) => {
  if (cause instanceof ORPCError) {
    return cause.message;
  }
  console.error(`[agent-tools] ${toolName} failed`, cause);
  return `${toolName} failed unexpectedly. Try again, or tell the person it isn't working.`;
};
