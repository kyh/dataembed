/**
 * Test-only: people signed up through better-auth (each with the workspace sign-up makes, set up
 * with its sample objects), and the app router called as their browser would call it, with their
 * session as it is now, or as a request bearing an API key. Not imported by application code.
 */
import { randomUUID } from "node:crypto";

import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { createRouterClient } from "@orpc/server";

import { getAuth } from "../auth/auth";
import { managedSchemaName } from "../datasource/managed/schema-manager";
import { getManagedPool } from "../datasource/pool-cache";
import { quoteIdent } from "../datasource/postgres/sql";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";

export interface SignedUpPerson {
  email: string;
  /** Their session cookie. */
  headers: Headers;
  id: string;
  /** Their personal workspace, made at sign-up. */
  organizationId: string;
  /** That workspace's slug: its pages' URLs, and what their calls in it name. */
  slug: string;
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
  const workspace = membership
    ? await db.query.organization.findFirst({ where: { id: membership.organizationId } })
    : undefined;
  if (!workspace) {
    throw new Error(`Signing up ${email} made no workspace.`);
  }
  return {
    email,
    headers,
    id: session.user.id,
    organizationId: workspace.id,
    slug: workspace.slug,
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
 * The app router as the person's browser calls it from a page of `workspace` (its slug, sent as
 * `WORKSPACE_HEADER`), or from a page of no workspace (an invitation's, say) without one, with
 * their session as it is at each call.
 */
export const asPerson = (person: { headers: Headers }, workspace?: string) =>
  createRouterClient(appRouter, {
    context: async () => ({
      headers: new Headers(workspace === undefined ? {} : { [WORKSPACE_HEADER]: workspace }),
      principal: { kind: "session" as const, session: await sessionOf(person) },
    }),
  });

/**
 * Removes these people and every workspace any of them belongs to, each with its managed schema
 * (signing up and creating a workspace set one up).
 */
export const removePeople = async (userIds: readonly string[]) => {
  if (userIds.length === 0) {
    return;
  }
  const memberships = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(inArray(member.userId, [...userIds]));
  const organizationIds = [...new Set(memberships.map((row) => row.organizationId))];
  for (const id of organizationIds) {
    // The managed pool ignores server notices ("drop cascades to …").
    await getManagedPool().unsafe(
      `DROP SCHEMA IF EXISTS ${quoteIdent(managedSchemaName(id))} CASCADE`,
    );
  }
  if (organizationIds.length > 0) {
    await db.delete(organization).where(inArray(organization.id, organizationIds));
  }
  await db.delete(user).where(inArray(user.id, [...userIds]));
};

/** The app router as a request bearing this API key, authenticated afresh at each call. */
export const asKey = (token: string) =>
  createRouterClient(appRouter, {
    context: () =>
      createORPCContext({ headers: new Headers({ authorization: `Bearer ${token}` }) }),
  });
