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

/**
 * What an agent is told when its input doesn't fit the tool's schema: each issue as
 * `path: message`.
 */
export const invalidInputMessage = (toolName: string, issues: readonly Issue[]) => {
  const described = issues.map((issue) => {
    const path = issue.path?.map(segment).join(".") ?? "";
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return `Invalid input for ${toolName}: ${described.join("; ")}`;
};

/**
 * What an agent is told when a tool fails. Service errors (`ORPCError`) carry messages written
 * for callers — a missing record, an invalid value, a missing scope — and pass through, with
 * validation issues as `path: message`; anything else is a fault whose details stay in the server
 * log.
 */
export const agentToolErrorMessage = (toolName: string, cause: unknown) => {
  if (cause instanceof ORPCError) {
    return cause.cause instanceof ValidationError
      ? invalidInputMessage(toolName, cause.cause.issues)
      : cause.message;
  }
  console.error(`[agent-tools] ${toolName} failed`, cause);
  return `${toolName} failed unexpectedly. Try again, or tell the person it isn't working.`;
};
