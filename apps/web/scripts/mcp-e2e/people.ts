// People as their browsers talk to the app: a cookie jar each, oRPC calls as the pages make them.
import assert from "node:assert/strict";

import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import { e2eFetch } from "./client-address";
import { membershipOf } from "./shapes";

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

/** oRPC's wire format: the output, or the error, under `json`. */
const rpcBodySchema = z.object({ json: jsonValueSchema.optional() });

interface RpcAnswer {
  body: JsonValue;
  status: number;
}

/** `workspace` is the slug; a call outside any workspace names none. */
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

const membershipsOf = z.object({ workspaces: z.array(membershipOf.shape.workspace) });

/** The workspace sign-up made the person, the only one they're in yet. */
export const firstWorkspace = async (person: Person) => {
  const {
    workspaces: [first],
  } = await rpcOk(person, "workspace/list", {}, membershipsOf);
  assert.ok(first, `sign-up made ${person.email}'s workspace`);
  return first;
};

const invitedOf = z.object({ invitation: z.object({ id: z.string() }) });

/** `workspace` is the slug. */
export const join = async (
  inviter: Person,
  person: Person,
  workspace: string,
  role: "admin" | "member" = "member",
) => {
  const { invitation } = await rpcOk(
    inviter,
    "workspace/invite",
    { email: person.email, role },
    invitedOf,
    workspace,
  );
  await rpcOk(person, "workspace/acceptInvitation", { id: invitation.id }, membershipOf);
};

const sampleOf = z.object({ dataSource: z.object({ sample: z.object({}).loose() }) });

export const giveSample = (person: Person, workspace: string) =>
  rpcOk(person, "dataSources/createSample", {}, sampleOf, workspace);
