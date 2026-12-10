import { ORPCError } from "@orpc/server";

import { rateLimitAddressOf } from "../auth/auth.ts";
import { OPERATOR_REFUSALS, operatorStanding } from "../auth/operators.ts";
import { allowAnyone, os, requireSession } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import { approveForOperator, joinWaitlist, listWaitlist } from "./waitlist.ts";

const forAnyone = os.waitlist.use(allowAnyone);

const forOperators = os.waitlist.use(requireSession).use(async ({ context, next }) => {
  const standing = operatorStanding(context.session.user);

  if (standing !== "operator") {
    throw new ORPCError("FORBIDDEN", { message: OPERATOR_REFUSALS[standing] });
  }

  return await next();
});

export const waitlistRouter = {
  approve: forOperators.approve.handler(
    async ({ context, input }) => await approveForOperator(context.session.user.id, input.email),
  ),
  join: forAnyone.join.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.waitlistJoin, { address: rateLimitAddressOf(context.headers) });
    await joinWaitlist(input.email);

    return { joined: true };
  }),
  list: forOperators.list.handler(async () => await listWaitlist()),
};
