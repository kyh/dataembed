import { z } from "zod";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";

import type { PageSearchParams } from "@/auth/next-path";
import { firstSearchParam } from "@/auth/next-path";

type Via = "email" | "github";

/** One sign-in or sign-up, from the press to the page leaving, and the notice it left. */
export type SignInAttempt =
  | { kind: "idle" }
  | { kind: "submitting"; via: "email"; email: string }
  | { kind: "submitting"; via: "github" }
  | { kind: "redirecting"; via: Via; by: "page" | "auth-client" }
  | { kind: "failed"; message: string }
  | { kind: "notApproved"; email: string | null }
  | { kind: "verifyEmail"; email: string };

/** What a page can open on: nothing is in flight before the person presses anything. */
export type SettledAttempt = Extract<
  SignInAttempt,
  { kind: "failed" | "idle" | "notApproved" | "verifyEmail" }
>;

/** What better-auth's client answers a sign-in or sign-up with. */
export type AuthAnswer =
  | { data: unknown; error: null }
  | {
      data: null;
      error: { code?: string | undefined; message?: string | undefined; status: number };
    };

export type SignInEvent =
  | { type: "start"; via: "email"; email: string }
  | { type: "start"; via: "github" }
  | { type: "answered"; answer: AuthAnswer }
  | { type: "unreachable" }
  | { type: "restored" };

type Submitting = Extract<SignInAttempt, { kind: "submitting" }>;

const CODE_PATTERN = /^\w{1,64}$/u;

const handedOffSchema = z.object({ redirect: z.literal(true), url: z.string() });

const awaitingVerificationSchema = z.object({ token: z.null() });

const EMAIL_NOT_VERIFIED = "EMAIL_NOT_VERIFIED";

const UNREACHABLE_MESSAGE = "Couldn't reach Dataembed. Check your connection and try again.";

const GITHUB_NOT_STARTED_MESSAGE = "GitHub sign-in didn't start. Try again.";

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
    ? { email: event.email, kind: "submitting", via: "email" }
    : { kind: "submitting", via: "github" }) satisfies Submitting;

const answeredOf = (attempt: Submitting, answer: AuthAnswer) => {
  const unverified =
    answer.error === null
      ? awaitingVerificationSchema.safeParse(answer.data).success
      : answer.error.code === EMAIL_NOT_VERIFIED;

  if (attempt.via === "email" && unverified) {
    return { email: attempt.email, kind: "verifyEmail" } satisfies SignInAttempt;
  }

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

  const handedOff = handedOffSchema.safeParse(answer.data).success;

  if (attempt.via === "github" && !handedOff) {
    return { kind: "failed", message: GITHUB_NOT_STARTED_MESSAGE } satisfies SignInAttempt;
  }

  return {
    by: handedOff ? "auth-client" : "page",
    kind: "redirecting",
    via: attempt.via,
  } satisfies SignInAttempt;
};

/**
 * The attempt `event` moves `attempt` to, or null when it may not: a start while one is in
 * flight, an answer to nothing, a restore of a page with nothing in flight.
 */
export const nextAttempt = (attempt: SignInAttempt, event: SignInEvent) => {
  switch (event.type) {
    case "start": {
      return inFlight(attempt) === null ? startOf(event) : null;
    }

    case "answered": {
      return attempt.kind === "submitting" ? answeredOf(attempt, event.answer) : null;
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
