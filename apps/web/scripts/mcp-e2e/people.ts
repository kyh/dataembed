/**
 * People of the e2e, as their browsers talk to the app over HTTP: a cookie jar per person, sign-up
 * through better-auth, and oRPC calls (`POST /api/orpc/<namespace>/<procedure>`, `{"json": …}`)
 * the way the app's pages make them.
 */
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { z } from "zod";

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
  const response = await fetch(`${person.origin}${path}`, {
    ...init,
    headers,
    redirect: "manual",
  });
  keepCookies(person, response);
  return response;
};

const RETRY_AFTER_LIMIT_SECONDS = 70;

/**
 * Signs a new person up (which creates their personal workspace). Sign-ups are limited per
 * address (5 a minute), so a run right after another waits out the limit once.
 */
export const signUp = async (origin: string, email: string, name: string): Promise<Person> => {
  const person: Person = { cookies: new Map(), email, name, origin };
  const body = JSON.stringify({ email, name, password: "password123" });
  const post = () =>
    browserFetch(person, "/api/auth/sign-up/email", {
      body,
      headers: { "content-type": "application/json" },
      method: "POST",
    });
  let response = await post();
  if (response.status === 429) {
    const seconds = Number(response.headers.get("x-retry-after") ?? RETRY_AFTER_LIMIT_SECONDS);
    console.log(`  (sign-ups are rate limited: waiting ${seconds}s)`);
    await sleep((Math.min(seconds, RETRY_AFTER_LIMIT_SECONDS) + 1) * 1000);
    response = await post();
  }
  assert.equal(response.status, 200, `sign-up of ${email}: ${await response.text()}`);
  return person;
};

/** oRPC's wire format: the output, or the error, under `json`. */
const rpcBodySchema = z.object({ json: jsonValueSchema.optional() });

export interface RpcAnswer {
  /** The output (or the error) the procedure answered with. */
  body: JsonValue;
  status: number;
}

/**
 * Calls a procedure as the person's browser does. `workspace` sends the workspace the page was
 * rendered for (`x-dataembed-workspace`), as the app's pages do.
 */
export const rpc = async (
  person: Person,
  procedure: string,
  input: JsonObject,
  workspace?: string,
): Promise<RpcAnswer> => {
  const headers = new Headers({ "content-type": "application/json" });
  if (workspace) {
    headers.set(WORKSPACE_HEADER, workspace);
  }
  const response = await browserFetch(person, `/api/orpc/${procedure}`, {
    body: JSON.stringify({ json: input }),
    headers,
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
