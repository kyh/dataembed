/**
 * What an agent session may spend, at list prices, in US cents: its platform budget, past which it
 * stops. Every AI feature spends the deployment's own Anthropic account, so every session has one.
 */
import type { PluginJobKind } from "@repo/contract/job/job-schema";

/** A copilot conversation, whole: past it the thread stops, and a new one starts afresh. */
export const THREAD_BUDGET_CENTS = 500;

/** An AI fill: a floor, then a share per record, up to a cap. */
const FILL_FLOOR_CENTS = 200;
const FILL_CENTS_PER_RECORD = 5;
export const FILL_BUDGET_MAX_CENTS = 5000;

/** An import from the web, whatever it finds. */
export const IMPORT_BUDGET_CENTS = 1000;

/** A job's budget: an import's fixed one; a fill's by how many records it fills (`total`). */
export const jobBudgetCents = (kind: PluginJobKind, total: number | null): number => {
  switch (kind) {
    case "fill": {
      const share = (total ?? 0) * FILL_CENTS_PER_RECORD;
      return Math.min(FILL_BUDGET_MAX_CENTS, Math.max(FILL_FLOOR_CENTS, share));
    }
    case "import": {
      return IMPORT_BUDGET_CENTS;
    }
    default: {
      throw kind satisfies never;
    }
  }
};
