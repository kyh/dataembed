import type { RouterOutputs } from "@repo/api";

export type WebsetSession = RouterOutputs["search"]["getSession"]["session"];
export type WebsetResult = WebsetSession["results"][number];
export type WebsetCriterion = WebsetSession["criteria"][number];
export type WebsetEnrichment = WebsetSession["enrichments"][number];
