import { usage } from "eve/events";
import type { HookContext } from "eve/hooks";
import { defineHook } from "eve/hooks";

// The file's name is the cancel's cause, which tells a budget's stop from a person's
// (`BUDGET_HOOK` in the service).
const stopAtBudget = async (ctx: HookContext) => {
  const { budgetSpent } = await import("@repo/service/agent/eve-agent");
  if (await budgetSpent(ctx.session.auth.current, usage(ctx.view).total.costUsd)) {
    ctx.cancel();
  }
};

export default defineHook({
  events: {
    "turn.started": (_event, ctx) => stopAtBudget(ctx),
    "usage.recorded": (_event, ctx) => stopAtBudget(ctx),
  },
});
