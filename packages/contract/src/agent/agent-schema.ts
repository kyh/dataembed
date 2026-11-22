import { z } from "zod";

export const AGENT_SESSION_KINDS = ["thread", "fill", "find_records"] as const;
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
