import type { RouterOutputs } from "@repo/contract";

export type WebsetSession = RouterOutputs["search"]["getSession"]["session"];
export type WebsetResult = WebsetSession["results"][number];
export type WebsetCriterion = WebsetSession["criteria"][number];
export type WebsetEnrichment = WebsetSession["enrichments"][number];

export const SESSION_STATUS_LABELS = {
  completed: "Completed",
  failed: "Failed",
  pending: "Starting…",
  processing: "Building",
} satisfies Record<WebsetSession["status"], string>;
