// An operator address acts only once verified: sign-up lets it through without proving it's theirs,
// so whoever signed up with it first must not approve anyone until they do.
import { env } from "../env";

interface Person {
  email: string;
  emailVerified: boolean;
}

export type OperatorStanding = "operator" | "unlisted" | "unverified";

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

export const OPERATOR_REFUSALS = {
  unlisted: "Only the deployment's operators see the waitlist and let people in.",
  unverified: "Verify your email address first: an operator acts once their address is verified.",
} as const satisfies Record<Exclude<OperatorStanding, "operator">, string>;
