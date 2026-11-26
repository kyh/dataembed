import { usage } from "eve/events";
import type { HookContext } from "eve/hooks";
import { defineHook } from "eve/hooks";

const stopAtBudget = async (ctx: HookContext) => {
  const { budgetSpent, copyBudgetSpent } = await import("@repo/service/agent/eve-agent");
  const auth = ctx.session.auth.current;
  const { costUsd } = usage(ctx.view).total;

  const spent =
    ctx.session.parent === undefined
      ? await budgetSpent(auth, costUsd)
      : await copyBudgetSpent(auth, ctx.session.id, costUsd);

  if (spent) {
    ctx.cancel();
  }
};

export default defineHook({
  events: {
    "turn.started": async (_event, ctx) => {
      await stopAtBudget(ctx);
    },
    "usage.recorded": async (_event, ctx) => {
      await stopAtBudget(ctx);
    },
  },
});
