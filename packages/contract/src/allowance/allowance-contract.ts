import { z } from "zod";

import { AGENT_GRANTS_REASON } from "../approval/approval-contract.ts";
import { workspaceProcedure } from "../base.ts";
import { allowanceRefInput, allowanceSchema } from "./allowance-schema.ts";

export const allowanceContract = {
  list: workspaceProcedure({
    summary: "List allowances",
    description:
      "The tools owners and admins always allow agents, newest first: each names its agent (a thread or job's session, an API key or a connected app), the tool's procedure and who allowed it.",
    access: {
      callers: "people",
      kind: "read",
      reason: AGENT_GRANTS_REASON,
    },
  }).output(z.object({ allowances: z.array(allowanceSchema) })),

  revoke: workspaceProcedure({
    summary: "Revoke an allowance",
    description:
      "Revokes an allowance: the agent's next call to that tool waits for approval again. Owners and admins.",
    access: {
      adminOnly: true,
      callers: "people",
      invalidates: ["allowances"],
      kind: "write",
      reason: AGENT_GRANTS_REASON,
    },
  })
    .input(allowanceRefInput)
    .output(z.object({ allowance: allowanceSchema })),
};
