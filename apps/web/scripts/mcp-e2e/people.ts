// People as their browsers talk to the app: a cookie jar each, oRPC calls as the pages make them.
import assert from "node:assert/strict";

import { createORPCClient, ORPCError } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RetryLinkPluginContext } from "@orpc/client/plugins";
import { RetryLinkPlugin } from "@orpc/client/plugins";
import type { ContractClient } from "@repo/contract";

import { e2eFetch } from "./client-address";

export interface Person {
  cookies: Map<string, string>;
  email: string;
  name: string;
  origin: string;
}

const cookieHeader = (person: Person) =>
  [...person.cookies].map(([name, value]) => `${name}=${value}`).join("; ");

const keepCookies = (person: Person, response: Response) => {
  for (const line of response.headers.getSetCookie()) {
    const [pair = ""] = line.split(";");
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (value === "" || /max-age=0/iu.test(line)) {
      person.cookies.delete(name);
    } else {
      person.cookies.set(name, value);
    }
  }
};

/** A request from the person's browser: their cookies, the app's origin, no redirects followed. */
export const browserFetch = async (person: Person, path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("origin", person.origin);
  if (person.cookies.size > 0) {
    headers.set("cookie", cookieHeader(person));
  }
  const response = await e2eFetch(`${person.origin}${path}`, {
    ...init,
    headers,
    redirect: "manual",
  });
  keepCookies(person, response);
  return response;
};

const PASSWORD = "password123";

/** From the run's own address (`e2eFetch`): sign-ups are limited to 5 a minute per address. */
export const signUp = async (origin: string, email: string, name: string): Promise<Person> => {
  const person: Person = { cookies: new Map(), email, name, origin };
  const response = await browserFetch(person, "/api/auth/sign-up/email", {
    body: JSON.stringify({ email, name, password: PASSWORD }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(response.status, 200, `sign-up of ${email}: ${await response.text()}`);
  return person;
};

export const signIn = async (origin: string, email: string, name: string): Promise<Person> => {
  const person: Person = { cookies: new Map(), email, name, origin };
  const response = await browserFetch(person, "/api/auth/sign-in/email", {
    body: JSON.stringify({ email, password: PASSWORD }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(response.status, 200, `sign-in of ${email}: ${await response.text()}`);
  return person;
};

/**
 * The person's browser's oRPC client: typed by the contract. A refusal is thrown as `ORPCError`,
 * its message saying who called what and what the server answered.
 */
export const api = (person: Person): ContractClient =>
  createORPCClient(
    new RPCLink<RetryLinkPluginContext>({
      fetch: (path, init) => browserFetch(person, path, init),
      interceptors: [
        async ({ next, path }) => {
          try {
            return await next();
          } catch (error) {
            if (!(error instanceof ORPCError)) {
              throw error;
            }
            const data = error.data === undefined ? "" : ` ${JSON.stringify(error.data)}`;
            throw new ORPCError(error.code, {
              cause: error,
              data: error.data,
              message: `${person.email} ${path.join("/")}: ${error.code} ${error.message}${data}`,
            });
          }
        },
      ],
      plugins: [new RetryLinkPlugin()],
      url: "/api/orpc",
    }),
  );

/** The workspace sign-up made the person, the only one they're in yet. */
export const firstWorkspace = async (person: Person) => {
  const {
    workspaces: [first],
  } = await api(person).workspace.list({});
  assert.ok(first, `sign-up made ${person.email}'s workspace`);
  return first;
};

/** `workspace` is the slug. */
export const join = async (
  inviter: Person,
  person: Person,
  workspace: string,
  role: "admin" | "member" = "member",
) => {
  const { invitation } = await api(inviter).workspace.invite({
    email: person.email,
    role,
    workspace,
  });
  await api(person).workspace.acceptInvitation({ id: invitation.id });
};

export const giveSample = async (person: Person, workspace: string) => {
  const { dataSource } = await api(person).dataSources.createSample({ workspace });
  assert.ok(dataSource.sample, `${dataSource.name} is the sample`);
};
