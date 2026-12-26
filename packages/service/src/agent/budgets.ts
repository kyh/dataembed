import type { JobKind } from "@repo/contract/job/job-schema";

export const THREAD_BUDGET_CENTS = 500;

/** One visitor's thread in the public demo. */
export const VISITOR_THREAD_BUDGET_CENTS = 50;

/** What every visitor to the public demo may spend together in a UTC day. */
export const PUBLIC_DEMO_DAILY_BUDGET_CENTS = 1000;

const FILL_FLOOR_CENTS = 200;
const FILL_CENTS_PER_RECORD = 5;
export const FILL_BUDGET_MAX_CENTS = 5000;

export const FIND_RECORDS_BUDGET_CENTS = 1000;

const AUTOMATION_RUN_BUDGET_CENTS = 200;

export const jobBudgetCents = (kind: JobKind, total: number | null) => {
  switch (kind) {
    case "fill": {
      const share = (total ?? 0) * FILL_CENTS_PER_RECORD;

      return Math.min(FILL_BUDGET_MAX_CENTS, Math.max(FILL_FLOOR_CENTS, share));
    }

    case "find_records": {
      return FIND_RECORDS_BUDGET_CENTS;
    }

    case "automation": {
      return AUTOMATION_RUN_BUDGET_CENTS;
    }

    default: {
      const exhaustive: never = kind;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
