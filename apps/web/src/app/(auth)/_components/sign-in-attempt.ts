import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { z } from "zod";

import type { PageSearchParams } from "#/auth/next-path.ts";
import { firstSearchParam } from "#/auth/next-path.ts";
import { UNREACHABLE_MESSAGE } from "#/auth/sign-in-code.ts";

type Via = "email" | Provider;

/** A sign-in that hands the person to another site and back. */
export type Provider = "claude" | "github";

/**
 * One sign-in or sign-up, from the press to the page leaving, and the notice it left. By email
 * it asks for a code (`submitting`), then waits for it to be entered (`code`).
 */
export type SignInAttempt =
  | { kind: "idle" }
  | { kind: "submitting"; via: "email"; email: string; name: string }
  | { kind: "submitting"; via: Provider }
  | { kind: "code"; email: string; name: string }
  | { kind: "redirecting"; via: Via; by: "page" | "auth-client" }
  | { kind: "failed"; message: string }
  | { kind: "notApproved"; email: string | null };

/** What a page can open on: nothing is in flight before the person presses anything. */
export type SettledAttempt = Extract<SignInAttempt, { kind: "failed" | "idle" | "notApproved" }>;

/** What better-auth's client answers a sign-in or sign-up with. */
export type AuthAnswer =
  | { data: unknown; error: null }
  | {
      data: null;
      error: { code?: string | undefined; message?: string | undefined; status: number };
    };

export type SignInEvent =
  | { type: "start"; via: "email"; email: string; name: string }
  | { type: "start"; via: Provider }
  | { type: "answered"; answer: AuthAnswer }
  | { type: "unreachable" }
  | { type: "back" }
  | { type: "restored" };

type Submitting = Extract<SignInAttempt, { kind: "submitting" }>;

type EnteringCode = Extract<SignInAttempt, { kind: "code" }>;

const CODE_PATTERN = /^\w{1,64}$/u;

const handedOffSchema = z.object({ redirect: z.literal(true), url: z.string() });

const NOT_STARTED_MESSAGES = {
  claude: "Claude sign-in didn't start. Try again.",
  github: "GitHub sign-in didn't start. Try again.",
} as const satisfies Record<Provider, string>;

/**
 * What the page opens on, from the code better-auth sends a sign-in it couldn't finish back with
 * (`?error=`, on the register page: its `onAPIError.errorURL`). It is URL data anyone can write,
 * so only a code's shape passes, and the page says what happened in its own words, never with
 * text from the URL.
 */
export const attemptOnLoad = (searchParams: PageSearchParams) => {
  const code = firstSearchParam(searchParams.error);

  if (code === undefined || !CODE_PATTERN.test(code)) {
    return { kind: "idle" } satisfies SettledAttempt;
  }

  return (
    code === SIGN_UP_NOT_APPROVED
      ? { email: null, kind: "notApproved" }
      : { kind: "failed", message: `That sign-in didn't finish (${code}). Try again.` }
  ) satisfies SettledAttempt;
};

/** The way an attempt is in flight by, from the press until the page leaves, else null. */
export const inFlight = (attempt: SignInAttempt) =>
  attempt.kind === "submitting" || attempt.kind === "redirecting" ? attempt.via : null;

const startOf = (event: Extract<SignInEvent, { type: "start" }>) =>
  (event.via === "email"
    ? { email: event.email, kind: "submitting", name: event.name, via: "email" }
    : { kind: "submitting", via: event.via }) satisfies Submitting;

const redirectingOf = (via: Via, answer: { data: unknown }) =>
  ({
    by: handedOffSchema.safeParse(answer.data).success ? "auth-client" : "page",
    kind: "redirecting",
    via,
  }) satisfies SignInAttempt;

const codeAnsweredOf = (attempt: EnteringCode, answer: AuthAnswer) => {
  if (answer.error === null) {
    return redirectingOf("email", answer);
  }

  return answer.error.code === SIGN_UP_NOT_APPROVED
    ? ({ email: attempt.email, kind: "notApproved" } satisfies SignInAttempt)
    : null;
};

const answeredOf = (attempt: Submitting, answer: AuthAnswer) => {
  if (answer.error !== null) {
    return (
      answer.error.code === SIGN_UP_NOT_APPROVED
        ? { email: attempt.via === "email" ? attempt.email : null, kind: "notApproved" }
        : {
            kind: "failed",
            message:
              answer.error.message ?? `That didn't go through (${answer.error.status}). Try again.`,
          }
    ) satisfies SignInAttempt;
  }

  if (attempt.via === "email") {
    return { email: attempt.email, kind: "code", name: attempt.name } satisfies SignInAttempt;
  }

  return handedOffSchema.safeParse(answer.data).success
    ? redirectingOf(attempt.via, answer)
    : ({ kind: "failed", message: NOT_STARTED_MESSAGES[attempt.via] } satisfies SignInAttempt);
};

/**
 * The attempt `event` moves `attempt` to, or null when it may not: a start while one is in
 * flight, an answer to nothing, a code refused for anything but the gate, a restore of a page
 * with nothing in flight.
 */
export const nextAttempt = (attempt: SignInAttempt, event: SignInEvent) => {
  switch (event.type) {
    case "start": {
      return inFlight(attempt) === null ? startOf(event) : null;
    }

    case "answered": {
      if (attempt.kind === "code") {
        return codeAnsweredOf(attempt, event.answer);
      }

      return attempt.kind === "submitting" ? answeredOf(attempt, event.answer) : null;
    }

    case "back": {
      return (attempt.kind === "code" ? { kind: "idle" } : null) satisfies SignInAttempt | null;
    }

    case "unreachable": {
      return (
        attempt.kind === "submitting" ? { kind: "failed", message: UNREACHABLE_MESSAGE } : null
      ) satisfies SignInAttempt | null;
    }

    case "restored": {
      return (inFlight(attempt) === null ? null : { kind: "idle" }) satisfies SignInAttempt | null;
    }

    default: {
      return event satisfies never;
    }
  }
};
