import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access.ts";
import { AGENT_GRANTS_REASON } from "../approval/approval-contract.ts";
import { workspaceBase } from "../base.ts";
import { allowanceRefInput, allowanceSchema } from "./allowance-schema.ts";

export const allowanceContract = {
  list: workspaceBase
    .meta(
      openapi({
        description:
          "The tools owners and admins always allow agents, newest first: each names its agent (a thread or job's session, an API key or a connected app), the tool's procedure and who allowed it.",
        summary: "List allowances",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: AGENT_GRANTS_REASON,
      }),
    )
    .output(z.object({ allowances: z.array(allowanceSchema) })),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes an allowance: the agent's next call to that tool waits for approval again. Owners and admins.",
        summary: "Revoke an allowance",
      }),
      access({
        callers: "people",
        invalidates: ["allowances"],
        kind: "write",
        reason: AGENT_GRANTS_REASON,
      }),
    )
    .input(allowanceRefInput)
    .output(z.object({ allowance: allowanceSchema })),
};
