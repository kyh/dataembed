import { env } from "../env.ts";

interface Person {
  email: string;
  emailVerified: boolean;
}

export type OperatorStanding = "operator" | "unlisted" | "unverified";

export const isOperatorAddress = (email: string, operators = env.OPERATOR_EMAILS) =>
  operators.has(email.trim().toLowerCase());

export const operatorStanding = (person: Person) => {
  if (!isOperatorAddress(person.email)) {
    return "unlisted" satisfies OperatorStanding;
  }

  return (person.emailVerified ? "operator" : "unverified") satisfies OperatorStanding;
};

export const OPERATOR_REFUSALS = {
  unlisted: "Only the deployment's operators see the waitlist and let people in.",
  unverified: "Verify your email address first: an operator acts once their address is verified.",
} as const satisfies Record<Exclude<OperatorStanding, "operator">, string>;
