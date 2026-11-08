/**
 * The deployment's operators (`OPERATOR_EMAILS`): who sees the waitlist and lets people in. A
 * listed address acts as an operator only once its owner verified it: sign-up lets an operator's
 * address through without proving it is theirs, so whoever signed up with it first must not
 * approve anyone until they do.
 */
import { env } from "../env";

/** The person as their session tells it. */
interface Person {
  email: string;
  emailVerified: boolean;
}

/** Where a person stands: not an operator, listed but unverified, or an operator. */
export type OperatorStanding = "operator" | "unlisted" | "unverified";

/** Whether `email` is listed in `operators`, as addresses compare (lower-cased). */
export const isOperatorAddress = (email: string, operators = env.OPERATOR_EMAILS) =>
  operators.has(email.trim().toLowerCase());

export const operatorStanding = (
  person: Person,
  operators = env.OPERATOR_EMAILS,
): OperatorStanding => {
  if (!isOperatorAddress(person.email, operators)) {
    return "unlisted";
  }
  return person.emailVerified ? "operator" : "unverified";
};

/** What a signed-in person who isn't an operator hears from an operator's procedure. */
export const OPERATOR_REFUSALS = {
  unlisted: "Only the deployment's operators see the waitlist and let people in.",
  unverified: "Verify your email address first: an operator acts once their address is verified.",
} as const satisfies Record<Exclude<OperatorStanding, "operator">, string>;
