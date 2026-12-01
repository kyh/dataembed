import "../testing/trusted-proxy-env.ts";

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { eq, inArray, like, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { oauthClients, rateLimits, users } from "@repo/db/drizzle-schema-auth";

import { dbSuiteSkip } from "../testing/db-suite.ts";
import { cookieOf, removePeople, signInWithCode } from "../testing/people.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { APP_URL } from "./app-url.ts";
import { getAuth } from "./auth.ts";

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

  if (request.cookie !== undefined && request.cookie !== "") {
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

  await runInOrder(
    Array.from({ length: count }, (_, index) => index),
    async () => {
      const response = await send(path, request);
      seen.push(response.status);
    },
  );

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

  const response = await signInWithCode(email, "Rate Limited");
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

  test("the 11th wrong code from one address within a minute is refused", async () => {
    const { email } = await signUp();

    const seen = await statuses(11, "/sign-in/email-otp", {
      body: { email, otp: "000000" },
      forwardedFor: freshIp(),
    });

    assert.ok(
      seen.slice(0, 10).every((status) => status === 400),
      seen.join(", "),
    );
    assert.equal(seen[10], 429);
  });

  test("the 4th code asked for from one address within a minute is refused", async () => {
    const { email } = await signUp();

    const seen = await statuses(4, "/email-otp/send-verification-otp", {
      body: { email, type: "sign-in" },
      forwardedFor: freshIp(),
    });

    assert.deepEqual(seen, [200, 200, 200, 429]);
  });

  test("an address registers at most 10 OAuth clients an hour, and asks for tokens 60 times a minute", async () => {
    const ip = freshIp();

    const register = async () =>
      await getAuth().handler(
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

    await runInOrder(
      Array.from({ length: 11 }, (_, attempt) => attempt),
      async () => {
        const response = await register();
        registered.push(response.status);
      },
    );

    assert.deepEqual(registered.slice(10), [429]);
    assert.ok(registered.slice(0, 10).every((status) => status < 300));
    await db.delete(oauthClients).where(eq(oauthClients.name, "Rate limited client"));

    const tokenIp = freshIp();

    const token = async () =>
      await getAuth().handler(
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

    await runInOrder(
      Array.from({ length: 61 }, (_, attempt) => attempt),
      async () => {
        const response = await token();
        exchanged.push(response.status);
      },
    );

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

    await runInOrder(
      Array.from({ length: 11 }, (_, attempt) => attempt),
      async () => {
        const response = await send("/sign-in/email-otp", {
          body: { email, otp: "000000" },
          forwardedFor: `${freshIp()}, ${real}, 10.0.0.5`,
        });

        seen.push(response.status);
      },
    );

    assert.ok(
      seen.slice(0, 10).every((status) => status === 400),
      seen.join(", "),
    );
    assert.equal(seen[10], 429);

    const claimed = freshIp();
    await send("/list-sessions", { cookie, forwardedFor: claimed });
    assert.equal(await counted(claimed, "/list-sessions"), true);
  });
});
