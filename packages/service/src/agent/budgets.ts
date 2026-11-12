// In US cents, as the AI Gateway reports model cost. Every AI feature spends the deployment's own
// gateway account, so every session has a budget (`apps/web/agent/hooks/budget.ts`).
import type { JobKind } from "@repo/contract/job/job-schema";

export const THREAD_BUDGET_CENTS = 500;

const FILL_FLOOR_CENTS = 200;
const FILL_CENTS_PER_RECORD = 5;
export const FILL_BUDGET_MAX_CENTS = 5000;

export const IMPORT_BUDGET_CENTS = 1000;

export const jobBudgetCents = (kind: JobKind, total: number | null): number => {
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
