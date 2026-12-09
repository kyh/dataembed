import { call } from "@orpc/server";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { procedureAtPath } from "../feature-routers.ts";
import type { ORPCContext } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";

/** Calls a procedure as `context`'s caller, through the app router: its access and approvals hold. */
export const callProcedureAs = async (
  context: ORPCContext,
  path: ProcedurePath,
  input: JsonObject,
) => {
  const output: unknown = await call(procedureAtPath(appRouter, path), input, { context });

  return output;
};
