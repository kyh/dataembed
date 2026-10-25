import { ORPCError } from "@orpc/server";

/**
 * Handler for procedures whose implementation hasn't landed yet (plugins, runs, AI settings, API
 * keys and the copilot are built on top of the core services in a follow-up). The procedures are
 * mounted — so `os.router` type-checks and authorization already applies — but answer
 * NOT_IMPLEMENTED.
 */
export const notImplemented = (): never => {
  throw new ORPCError("NOT_IMPLEMENTED", { message: "Not implemented yet" });
};
