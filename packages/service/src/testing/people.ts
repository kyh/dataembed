import { randomUUID } from "node:crypto";

import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, user } from "@repo/db/drizzle-schema-auth";

import { createRouterClient } from "@orpc/server";

import { getAuth } from "../auth/auth";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import { connectSalesSample, dropSalesSample } from "./workspace.fixture";

export interface SignedUpPerson {
  email: string;
  headers: Headers;
  id: string;
  organizationId: string;
  slug: string;
}

export const cookieOf = (response: Response) =>
  new Headers({
    cookie: response.headers
      .getSetCookie()
      .map((line) => line.split(";")[0] ?? "")
      .join("; "),
  });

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

  await connectSalesSample(workspace.id);

  return {
    email,
    headers,
    id: session.user.id,
    organizationId: workspace.id,
    slug: workspace.slug,
  } satisfies SignedUpPerson;
};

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

export const sessionOf = async (person: { headers: Headers }) => {
  const session = await getAuth().api.getSession({ headers: person.headers });

  if (!session) {
    throw new Error("The person has no session.");
  }

  return session;
};

export const asPerson = (person: { headers: Headers }) =>
  createRouterClient(appRouter, {
    context: async () => ({
      headers: new Headers(),
      principal: { kind: "session" as const, session: await sessionOf(person) },
    }),
  });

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
    await dropSalesSample(id);
  }

  if (organizationIds.length > 0) {
    await db.delete(organization).where(inArray(organization.id, organizationIds));
  }

  await db.delete(user).where(inArray(user.id, [...userIds]));
};

export const asKey = (token: string) =>
  createRouterClient(appRouter, {
    context: () =>
      createORPCContext({ headers: new Headers({ authorization: `Bearer ${token}` }) }),
  });
