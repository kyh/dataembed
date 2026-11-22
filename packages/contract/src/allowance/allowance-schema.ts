import { z } from "zod";

const allowanceAgentSchema = z.discriminatedUnion("kind", [
  z.object({ agentSessionId: z.string(), kind: z.literal("agent_session") }),
  z.object({ apiKeyId: z.string(), kind: z.literal("api_key") }),
  z.object({ connectedAppId: z.string(), kind: z.literal("connected_app") }),
]);

export type AllowanceAgent = z.infer<typeof allowanceAgentSchema>;

export const allowanceSchema = z.object({
  agent: allowanceAgentSchema,
  createdAt: z.string(),
  /** Null once the person who allowed it is gone. */
  createdByName: z.string().nullable(),
  id: z.string(),
  /** The tool, by its procedure (`records.delete`). */
  procedure: z.string(),
});

export type Allowance = z.infer<typeof allowanceSchema>;

export const allowanceRefInput = z.object({
  allowanceId: z.uuid().describe("The allowance's id, as allowances.list gives it"),
});
