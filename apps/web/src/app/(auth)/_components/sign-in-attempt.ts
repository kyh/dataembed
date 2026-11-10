import { z } from "zod";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";

import type { PageSearchParams } from "@/auth/next-path";
import { firstSearchParam } from "@/auth/next-path";

export type Via = "email" | "github";

/** One sign-in or sign-up, from the press to the page leaving, and the notice it left. */
export type SignInAttempt =
  | { kind: "idle" }
  | { kind: "submitting"; via: "email"; email: string }
  | { kind: "submitting"; via: "github" }
  | { kind: "redirecting"; via: Via; by: "page" | "auth-client" }
  | { kind: "failed"; message: string }
  /** `email` is null back from GitHub, whose address the page never saw. */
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
  | { type: "start"; via: "email"; email: string }
  | { type: "start"; via: "github" }
  | { type: "answered"; answer: AuthAnswer }
  /** The call rejected: no HTTP answer came back. */
  | { type: "unreachable" }
  /** The page came back from the back/forward cache (`pageshow` with `persisted`). */
  | { type: "restored" };

type Submitting = Extract<SignInAttempt, { kind: "submitting" }>;

/** What a code looks like: better-auth's (`state_mismatch`) and ours (`SIGN_UP_NOT_APPROVED`). */
const CODE_PATTERN = /^\w{1,64}$/u;

/**
 * A sign-in that continues an app's OAuth authorization, and GitHub's, hand off to better-auth's
 * client, which navigates itself.
 */
const handedOffSchema = z.object({ redirect: z.literal(true), url: z.string() });

const UNREACHABLE_MESSAGE = "Couldn't reach Dataembed. Check your connection and try again.";

const GITHUB_NOT_STARTED_MESSAGE = "GitHub sign-in didn't start. Try again.";

/**
 * What the page opens on, from the code better-auth sends a sign-in it couldn't finish back with
 * (`?error=`, on the register page: its `onAPIError.errorURL`). It is URL data anyone can write,
 * so only a code's shape passes, and the page says what happened in its own words, never with
 * text from the URL.
 */
export const attemptOnLoad = (searchParams: PageSearchParams): SettledAttempt => {
  const code = firstSearchParam(searchParams.error);
  if (code === undefined || !CODE_PATTERN.test(code)) {
    return { kind: "idle" };
  }
  return code === SIGN_UP_NOT_APPROVED
    ? { email: null, kind: "notApproved" }
    : { kind: "failed", message: `That sign-in didn't finish (${code}). Try again.` };
};

/** The way an attempt is in flight by, from the press until the page leaves, else null. */
export const inFlight = (attempt: SignInAttempt): Via | null =>
  attempt.kind === "submitting" || attempt.kind === "redirecting" ? attempt.via : null;

const startOf = (event: Extract<SignInEvent, { type: "start" }>): Submitting =>
  event.via === "email"
    ? { email: event.email, kind: "submitting", via: "email" }
    : { kind: "submitting", via: "github" };

const answeredOf = (attempt: Submitting, answer: AuthAnswer): SignInAttempt => {
  if (answer.error !== null) {
    return answer.error.code === SIGN_UP_NOT_APPROVED
      ? { email: attempt.via === "email" ? attempt.email : null, kind: "notApproved" }
      : {
          kind: "failed",
          message:
            answer.error.message ?? `That didn't go through (${answer.error.status}). Try again.`,
        };
  }
  const handedOff = handedOffSchema.safeParse(answer.data).success;
  if (attempt.via === "github" && !handedOff) {
    return { kind: "failed", message: GITHUB_NOT_STARTED_MESSAGE };
  }
  return { by: handedOff ? "auth-client" : "page", kind: "redirecting", via: attempt.via };
};

/**
 * The attempt `event` moves `attempt` to, or null when it may not: a start while one is in
 * flight, an answer to nothing, a restore of a page with nothing in flight.
 */
export const nextAttempt = (attempt: SignInAttempt, event: SignInEvent): SignInAttempt | null => {
  switch (event.type) {
    case "start": {
      return inFlight(attempt) === null ? startOf(event) : null;
    }
    case "answered": {
      return attempt.kind === "submitting" ? answeredOf(attempt, event.answer) : null;
    }
    case "unreachable": {
      return attempt.kind === "submitting"
        ? { kind: "failed", message: UNREACHABLE_MESSAGE }
        : null;
    }
    case "restored": {
      return inFlight(attempt) === null ? null : { kind: "idle" };
    }
    default: {
      return event satisfies never;
    }
  }
};
