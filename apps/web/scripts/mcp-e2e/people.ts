/**
 * People of the e2e, as their browsers talk to the app over HTTP: a cookie jar per person, sign-up
 * through better-auth, and oRPC calls (`POST /api/orpc/<namespace>/<procedure>`, `{"json": …}`)
 * the way the app's pages make them.
 */
import assert from "node:assert/strict";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import { e2eFetch } from "./client-address";

export interface Person {
  /** Cookie name → value, as the browser keeps them. */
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

/** Every person's password. */
const PASSWORD = "password123";

/**
 * Signs a new person up (which creates their workspace, set up). Sign-ups are limited to 5 a
 * minute per address: the run's four come from an address of its own (`e2eFetch`).
 */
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

/** Signs in a person who signed up before. */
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

/** oRPC's wire format: the output, or the error, under `json`. */
const rpcBodySchema = z.object({ json: jsonValueSchema.optional() });

interface RpcAnswer {
  /** The output (or the error) the procedure answered with. */
  body: JsonValue;
  status: number;
}

/**
 * Calls a procedure as the person's browser does. `workspace` names the workspace the call is
 * for, by slug (the input's `workspace`), as a page of it does; a call outside any workspace (the
 * person's workspaces, an invitation) names none.
 */
export const rpc = async (
  person: Person,
  procedure: string,
  input: JsonObject,
  workspace?: string,
): Promise<RpcAnswer> => {
  const response = await browserFetch(person, `/api/orpc/${procedure}`, {
    body: JSON.stringify({ json: workspace === undefined ? input : { ...input, workspace } }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  const answer = rpcBodySchema.safeParse(await response.json());
  return { body: answer.data?.json ?? null, status: response.status };
};

/** A procedure call that must succeed; its output, as `output` reads it. */
export const rpcOk = async <T>(
  person: Person,
  procedure: string,
  input: JsonObject,
  output: z.ZodType<T>,
  workspace?: string,
): Promise<T> => {
  const answer = await rpc(person, procedure, input, workspace);
  assert.equal(
    answer.status,
    200,
    `${person.email} ${procedure}: ${answer.status} ${JSON.stringify(answer.body)}`,
  );
  return output.parse(answer.body);
};
