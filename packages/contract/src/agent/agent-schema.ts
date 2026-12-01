import { z } from "zod";

import { JOB_KINDS } from "../job/job-schema.ts";

export const AGENT_SESSION_KINDS = ["thread", ...JOB_KINDS] as const;
const agentSessionKindSchema = z.enum(AGENT_SESSION_KINDS);

export type AgentSessionKind = z.infer<typeof agentSessionKindSchema>;

export const AGENT_SESSION_STATUSES = ["starting", "running", "idle", "ended", "failed"] as const;
const agentSessionStatusSchema = z.enum(AGENT_SESSION_STATUSES);

export type AgentSessionStatus = z.infer<typeof agentSessionStatusSchema>;

/** Why a finished session ended, in eve's words; an outcome eve added later is stored as `other`. */
export const AGENT_SESSION_END_REASONS = [
  "endTurn",
  "cancelled",
  "budgetReached",
  "retriesExhausted",
  "gone",
  "other",
] as const;

export type AgentSessionEndReason = (typeof AGENT_SESSION_END_REASONS)[number];
