import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { publicBase, sessionBase } from "../base";
import {
  OPERATOR_PATH,
  waitlistApprovedSchema,
  waitlistEmailInput,
  waitlistEntriesSchema,
} from "./waitlist-schema";

const OPERATORS_ONLY = `Only the deployment's operators let people in, signed in on the operator page (${OPERATOR_PATH}): it opens sign-up to someone, outside any workspace.`;

/** For the deployment's operators (`OPERATOR_EMAILS`), each signed in with a verified address. */
const operatorBase = sessionBase.errors({
  FORBIDDEN: { message: "Not an operator, or an operator whose address isn't verified yet" },
});

export const waitlistContract = {
  approve: operatorBase
    .meta(
      openapi({
        description:
          "Lets an address in: whoever signs up with it gets an account. It needn't be on the waitlist yet. The answer's outcome is approved (this call let it in; emailDelivery says whether the sign-up email went) or already_approved (it was let in before; nothing is sent again).",
        summary: "Let someone in",
      }),
      access({
        callers: "people",
        idempotent: true,
        invalidates: ["waitlist.list"],
        irreversible: true,
        kind: "write",
        openWorld: true,
        reason: OPERATORS_ONLY,
      }),
    )
    .input(waitlistEmailInput)
    .output(waitlistApprovedSchema),

  join: publicBase
    .meta(
      openapi({
        description:
          "Puts an address on the waitlist; no credential needed. The answer is the same whether or not it was there already, or was let in.",
        summary: "Join the waitlist",
      }),
      access({
        callers: "anyone",
        idempotent: true,
        invalidates: ["waitlist.list"],
        kind: "write",
      }),
    )
    .input(waitlistEmailInput)
    .output(z.object({ joined: z.literal(true) })),

  list: operatorBase
    .meta(
      openapi({
        description:
          "Every address on the waitlist: those waiting, then those let in, each saying whether someone has signed up with it.",
        summary: "List the waitlist",
      }),
      access({ callers: "people", kind: "read", reason: OPERATORS_ONLY }),
    )
    .input(z.object({}))
    .output(waitlistEntriesSchema),
};
