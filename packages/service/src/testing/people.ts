import { randomUUID } from "node:crypto";

import { createRouterClient } from "@orpc/server";
import { inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import { getAuth } from "../auth/auth";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import { dropSalesSample } from "./workspace.fixture";

export interface SignedUpPerson {
  email: string;
  headers: Headers;
  id: string;
  workspaceId: string;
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

  const membership = await db.query.members.findFirst({ where: { userId: session.user.id } });

  const workspace = membership
    ? await db.query.workspaces.findFirst({ where: { id: membership.workspaceId } })
    : undefined;

  if (!workspace) {
    throw new Error(`Signing up ${email} made no workspace.`);
  }

  return {
    email,
    headers,
    id: session.user.id,
    slug: workspace.slug,
    workspaceId: workspace.id,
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
      principal: { kind: "user" as const, session: await sessionOf(person) },
    }),
  });

export const removePeople = async (userIds: readonly string[]) => {
  if (userIds.length === 0) {
    return;
  }

  const memberships = await db
    .select({ workspaceId: members.workspaceId })
    .from(members)
    .where(inArray(members.userId, [...userIds]));

  const workspaceIds = [...new Set(memberships.map((row) => row.workspaceId))];

  for (const id of workspaceIds) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await dropSalesSample(id);
  }

  if (workspaceIds.length > 0) {
    await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
  }

  await db.delete(users).where(inArray(users.id, [...userIds]));
};

export const asKey = (token: string) =>
  createRouterClient(appRouter, {
    context: () =>
      createORPCContext({ headers: new Headers({ authorization: `Bearer ${token}` }) }),
  });
