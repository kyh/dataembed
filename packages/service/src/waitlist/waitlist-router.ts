import { ORPCError } from "@orpc/server";

import { clientAddressOf } from "../auth/auth";
import { OPERATOR_REFUSALS, operatorStanding } from "../auth/operators";
import { allowAnyone, os, requireSession } from "../orpc";
import { RATE_LIMITS, takeClientRateLimit } from "../rate-limit";
import { approveForOperator, joinWaitlist, listWaitlist } from "./waitlist";

/**
 * Requests whose address can't be trusted (a deployment behind a proxy it wasn't told about)
 * share one counter: the limit holds for them together rather than not at all.
 */
const UNKNOWN_ADDRESS = "unknown";

/** Anyone, signed in or not. */
const forAnyone = os.waitlist.use(allowAnyone);

/** The deployment's operators, signed in with their address verified (`auth/operators.ts`). */
const forOperators = os.waitlist.use(requireSession).use(({ context, next }) => {
  const standing = operatorStanding(context.session.user);
  if (standing !== "operator") {
    throw new ORPCError("FORBIDDEN", { message: OPERATOR_REFUSALS[standing] });
  }
  return next();
});

/** Joining the waitlist, and operators letting people in. */
export const waitlistRouter = {
  approve: forOperators.approve.handler(({ context, input }) =>
    approveForOperator(context.session.user.id, input.email),
  ),
  join: forAnyone.join.handler(async ({ context, input }) => {
    await takeClientRateLimit(
      RATE_LIMITS.waitlistJoin,
      clientAddressOf(context.headers) ?? UNKNOWN_ADDRESS,
    );
    await joinWaitlist(input.email);
    return { joined: true };
  }),
  list: forOperators.list.handler(() => listWaitlist()),
};
