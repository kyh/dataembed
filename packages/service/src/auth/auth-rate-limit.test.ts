import "../testing/trusted-proxy-env";

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq, inArray, like, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { oauthClients, rateLimits, users } from "@repo/db/drizzle-schema-auth";

import { dbSuiteSkip } from "../testing/db-suite";
import { cookieOf, removePeople } from "../testing/people";
import { closeTestPools } from "../testing/workspace.fixture";
import { APP_URL } from "./app-url";
import { getAuth } from "./auth";

const origin = APP_URL;

const used = new Set<string>();

const freshIp = () => {
  const ip = `198.${18 + randomInt(2)}.${randomInt(256)}.${randomInt(1, 255)}`;
  used.add(ip);

  return ip;
};

interface AuthRequest {
  body?: Record<string, string>;
  cookie?: string;
  forwardedFor: string;
}

const send = async (path: string, request: AuthRequest) => {
  const headers = new Headers({ origin, "x-forwarded-for": request.forwardedFor });

  if (request.cookie) {
    headers.set("cookie", request.cookie);
  }

  if (request.body) {
    headers.set("content-type", "application/json");
  }

  return await getAuth().handler(
    new Request(`${origin}/api/auth${path}`, {
      body: request.body ? JSON.stringify(request.body) : undefined,
      headers,
      method: request.body ? "POST" : "GET",
    }),
  );
};

const statuses = async (count: number, path: string, request: AuthRequest) => {
  const seen: number[] = [];

  for (let index = 0; index < count; index += 1) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    const response = await send(path, request);
    seen.push(response.status);
  }

  return seen;
};

const counted = async (ip: string, path: string) => {
  const rows = await db
    .select()
    .from(rateLimits)
    .where(eq(rateLimits.key, `${ip}|${path}`));

  return rows.length > 0;
};

const emails: string[] = [];

const signUp = async () => {
  const email = `${randomUUID()}@example.com`;
  emails.push(email);

  const response = await send("/sign-up/email", {
    body: { email, name: "Rate Limited", password: "password123" },
    forwardedFor: freshIp(),
  });

  assert.equal(response.status, 200);

  return { cookie: cookieOf(response).get("cookie") ?? "", email };
};

describe("auth rate limits", { skip: dbSuiteSkip }, () => {
  after(async () => {
    const people = await db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.email, emails));

    await removePeople(people.map((row) => row.id));

    if (used.size > 0) {
      await db
        .delete(rateLimits)
        .where(or(...[...used].map((ip) => like(rateLimits.key, `${ip}|%`))));
    }

    await closeTestPools();
  });

  test("session reads aren't counted at all", async () => {
    const { cookie } = await signUp();
    const ip = freshIp();
    const seen = await statuses(15, "/get-session", { cookie, forwardedFor: ip });
    assert.deepEqual(
      seen,
      Array.from({ length: 15 }, () => 200),
    );
    assert.equal(await counted(ip, "/get-session"), false);
  });

  test("the 11th wrong password from one address within a minute is refused", async () => {
    const { email } = await signUp();

    const seen = await statuses(11, "/sign-in/email", {
      body: { email, password: "wrong-password" },
      forwardedFor: freshIp(),
    });

    assert.deepEqual(seen, [...Array.from({ length: 10 }, () => 401), 429]);
  });

  test("the 6th wrong password check from one address within a minute is refused", async () => {
    const { cookie } = await signUp();

    const seen = await statuses(6, "/verify-password", {
      body: { password: "wrong-password" },
      cookie,
      forwardedFor: freshIp(),
    });

    assert.deepEqual(seen, [...Array.from({ length: 5 }, () => 400), 429]);
  });

  test("an address registers at most 10 OAuth clients an hour, and asks for tokens 60 times a minute", async () => {
    const ip = freshIp();

    const register = () =>
      getAuth().handler(
        new Request(`${origin}/api/auth/oauth2/register`, {
          body: JSON.stringify({
            client_name: "Rate limited client",
            redirect_uris: ["http://127.0.0.1:40000/callback"],
            token_endpoint_auth_method: "none",
          }),
          headers: { "content-type": "application/json", "x-forwarded-for": ip },
          method: "POST",
        }),
      );

    const registered: number[] = [];

    for (let attempt = 0; attempt < 11; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      const response = await register();
      registered.push(response.status);
    }

    assert.deepEqual(registered.slice(10), [429]);
    assert.ok(registered.slice(0, 10).every((status) => status < 300));
    await db.delete(oauthClients).where(eq(oauthClients.name, "Rate limited client"));

    const tokenIp = freshIp();

    const token = () =>
      getAuth().handler(
        new Request(`${origin}/api/auth/oauth2/token`, {
          body: new URLSearchParams({ client_id: "nobody", grant_type: "refresh_token" }),
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "x-forwarded-for": tokenIp,
          },
          method: "POST",
        }),
      );

    const exchanged: number[] = [];

    for (let attempt = 0; attempt < 61; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      const response = await token();
      exchanged.push(response.status);
    }

    assert.ok(exchanged.slice(0, 60).every((status) => status !== 429));
    assert.equal(exchanged[60], 429);
  });

  test("behind a trusted proxy, the counter is the address the proxy saw", async () => {
    const { cookie, email } = await signUp();
    const client = freshIp();
    await send("/list-sessions", { cookie, forwardedFor: `${client}, 10.0.0.5` });
    assert.equal(await counted(client, "/list-sessions"), true);
    assert.equal(await counted("10.0.0.5", "/list-sessions"), false);

    const seen: number[] = [];
    const real = freshIp();

    for (let attempt = 0; attempt < 11; attempt += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
      const response = await send("/sign-in/email", {
        body: { email, password: "wrong-password" },
        forwardedFor: `${freshIp()}, ${real}, 10.0.0.5`,
      });

      seen.push(response.status);
    }

    assert.deepEqual(seen, [...Array.from({ length: 10 }, () => 401), 429]);

    const claimed = freshIp();
    await send("/list-sessions", { cookie, forwardedFor: claimed });
    assert.equal(await counted(claimed, "/list-sessions"), true);
  });
});
