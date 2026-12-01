import { ORPCError } from "@orpc/server";

import { clientAddressOf } from "../auth/auth.ts";
import { OPERATOR_REFUSALS, operatorStanding } from "../auth/operators.ts";
import { allowAnyone, os, requireSession } from "../orpc.ts";
import { RATE_LIMITS, takeClientRateLimit } from "../rate-limit.ts";
import { approveForOperator, joinWaitlist, listWaitlist } from "./waitlist.ts";

const UNKNOWN_ADDRESS = "unknown";

const forAnyone = os.waitlist.use(allowAnyone);

const forOperators = os.waitlist.use(requireSession).use(({ context, next }) => {
  const standing = operatorStanding(context.session.user);

  if (standing !== "operator") {
    throw new ORPCError("FORBIDDEN", { message: OPERATOR_REFUSALS[standing] });
  }

  return next();
});

export const waitlistRouter = {
  approve: forOperators.approve.handler(
    async ({ context, input }) => await approveForOperator(context.session.user.id, input.email),
  ),
  join: forAnyone.join.handler(async ({ context, input }) => {
    await takeClientRateLimit(
      RATE_LIMITS.waitlistJoin,
      clientAddressOf(context.headers) ?? UNKNOWN_ADDRESS,
    );
    await joinWaitlist(input.email);

    return { joined: true };
  }),
  list: forOperators.list.handler(async () => await listWaitlist()),
};
