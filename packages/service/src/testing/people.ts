/**
 * Test-only: people signed up through better-auth (each with the personal workspace sign-up
 * makes), and the app router called as their browser would call it, with their session as it is
 * now, or as a request bearing an API key. Not imported by application code.
 */
import { randomUUID } from "node:crypto";

import { db } from "@repo/db/drizzle-client";

import { createRouterClient } from "@orpc/server";

import { getAuth } from "../auth/auth";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";

export interface SignedUpPerson {
  email: string;
  /** Their session cookie. */
  headers: Headers;
  id: string;
  /** Their personal workspace, made at sign-up. */
  organizationId: string;
}

/** The `cookie` header for a response's `set-cookie` headers. */
export const cookieOf = (response: Response) =>
  new Headers({
    cookie: response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0] ?? "")
      .join("; "),
  });

/** Signs a new person up (a unique address unless one is given). */
export const signUp = async (name: string, email = `${randomUUID()}@example.com`) => {
  const response = await getAuth().api.signUpEmail({
    asResponse: true,
    body: { email, name, password: "password123" },
  });
  if (response.status !== 200) {
    throw new Error(`Signing up ${email} failed with ${response.status}.`);
  }
  const headers = cookieOf(response);
  const session = await getAuth().api.getSession({ headers });
  if (!session) {
    throw new Error(`Signing up ${email} left no session.`);
  }
  const membership = await db.query.member.findFirst({ where: { userId: session.user.id } });
  if (!membership) {
    throw new Error(`Signing up ${email} made no workspace.`);
  }
  return {
    email,
    headers,
    id: session.user.id,
    organizationId: membership.organizationId,
  } satisfies SignedUpPerson;
};

/** Signs `person` in again: a new session of theirs. */
export const signIn = async (person: { email: string }) => {
  const response = await getAuth().api.signInEmail({
    asResponse: true,
    body: { email: person.email, password: "password123" },
  });
  if (response.status !== 200) {
    throw new Error(`Signing ${person.email} in failed with ${response.status}.`);
  }
  return { headers: cookieOf(response) };
};

/** The person's session as it is stored now (not a cookie cache). */
export const sessionOf = async (person: { headers: Headers }) => {
  const session = await getAuth().api.getSession({
    headers: person.headers,
    query: { disableCookieCache: true },
  });
  if (!session) {
    throw new Error("The person has no session.");
  }
  return session;
};

/**
 * The app router as the person's browser calls it (the tab names no workspace), with their
 * session as it is at each call.
 */
export const asPerson = (person: { headers: Headers }) =>
  createRouterClient(appRouter, {
    context: async () => ({
      headers: new Headers(),
      principal: { kind: "session" as const, session: await sessionOf(person) },
    }),
  });

/** The app router as a request bearing this API key, authenticated afresh at each call. */
export const asKey = (token: string) =>
  createRouterClient(appRouter, {
    context: () =>
      createORPCContext({ headers: new Headers({ authorization: `Bearer ${token}` }) }),
  });
