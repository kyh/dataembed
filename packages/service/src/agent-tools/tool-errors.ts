import { outcomeUnknownData } from "@repo/contract/record/record-schema";
import { ORPCError, ValidationError } from "@orpc/server";

/** An issue as Standard Schema (and zod) report it. */
interface Issue {
  message: string;
  path?: readonly (PropertyKey | { key: PropertyKey })[];
}

const isKeyed = (part: PropertyKey | { key: PropertyKey }): part is { key: PropertyKey } =>
  typeof part === "object";

const segment = (part: PropertyKey | { key: PropertyKey }) =>
  String(isKeyed(part) ? part.key : part);

/** Validation issues as `path: message`, one after another. */
export const issuesText = (issues: readonly Issue[]) =>
  issues
    .map((issue) => {
      const path = issue.path?.map(segment).join(".") ?? "";
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");

/** What an agent is told when its input doesn't fit the tool's schema. */
export const invalidInputMessage = (toolName: string, issues: readonly Issue[]) =>
  `Invalid input for ${toolName}: ${issuesText(issues)}`;

/**
 * What an agent is told when a tool fails. Service errors (`ORPCError`) carry messages written
 * for callers — a missing record, an invalid value, a missing scope — and pass through, with
 * validation issues as `path: message` and an `OUTCOME_UNKNOWN` write's record ids; anything else
 * is a fault whose details stay in the server log.
 */
export const agentToolErrorMessage = (toolName: string, cause: unknown) => {
  if (cause instanceof ORPCError) {
    if (cause.cause instanceof ValidationError) {
      return invalidInputMessage(toolName, cause.cause.issues);
    }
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
