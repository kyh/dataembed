import type { RouterOutputs } from "@repo/api";

export type WebsetSession = RouterOutputs["search"]["getSession"]["session"];
export type WebsetResult = WebsetSession["results"][number];
export type WebsetCriterion = WebsetSession["criteria"][number];
export type WebsetEnrichment = WebsetSession["enrichments"][number];

export const SESSION_STATUS_LABELS = {
  pending: "Starting…",
  processing: "Building",
  completed: "Completed",
  failed: "Failed",
} satisfies Record<WebsetSession["status"], string>;
