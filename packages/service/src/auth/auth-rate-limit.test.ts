// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/trusted-proxy-env";

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq, inArray, like, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, oauthClient, organization, rateLimit, user } from "@repo/db/drizzle-schema-auth";

import { parseEnv } from "../env";
import { dbSuiteSkip } from "../testing/db-suite";
import { APP_URL } from "./app-url";
import { getAuth } from "./auth";
import { clientIpConfig } from "./client-ip";

/**
 * better-auth's rate limits, through its real handler and database counters: session reads
 * aren't throttled, credential paths and OAuth client registration and tokens are, and with
 * `AUTH_TRUSTED_PROXIES` the counter is keyed on the address the proxy saw, not on whatever a
 * client puts in X-Forwarded-For.
 *
 * A directly exposed `next start` has no trustworthy header: Next only fills X-Forwarded-For in
 * when a client sent none, so a single-valued X-Forwarded-For is still the client's own claim (the
 * last test shows it). Such a deployment needs a proxy in front and `AUTH_CLIENT_IP_HEADER` or
 * `AUTH_TRUSTED_PROXIES` set.
 */

const origin = APP_URL;

/** Addresses used in this run, for clean-up (the counters persist across runs). */
const used = new Set<string>();

/** A client address no earlier request used (from 198.18.0.0/15, the benchmarking range). */
const freshIp = () => {
  const ip = `198.${18 + randomInt(2)}.${randomInt(256)}.${randomInt(1, 255)}`;
  used.add(ip);
  return ip;
};

interface AuthRequest {
  body?: Record<string, string>;
  cookie?: string;
  /** The X-Forwarded-For the request arrives with. */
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

/** Statuses of `count` identical requests, in order. */
const statuses = async (count: number, path: string, request: AuthRequest) => {
  const seen: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const response = await send(path, request);
    seen.push(response.status);
  }
  return seen;
};

/** Whether a rate-limit counter exists for this address and path. */
const counted = async (ip: string, path: string) => {
  const rows = await db
    .select()
    .from(rateLimit)
    .where(eq(rateLimit.key, `${ip}|${path}`));
  return rows.length > 0;
};

const emails: string[] = [];

/** Signs a new user up (from a fresh address) and returns their session cookie. */
const signUp = async () => {
  const email = `${randomUUID()}@example.com`;
  emails.push(email);
  const response = await send("/sign-up/email", {
    body: { email, name: "Rate Limited", password: "password123" },
    forwardedFor: freshIp(),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .join("; ");
  return { cookie, email };
};

describe("auth rate limits", { skip: dbSuiteSkip }, () => {
  after(async () => {
    const users = await db.select({ id: user.id }).from(user).where(inArray(user.email, emails));
    const userIds = users.map((row) => row.id);
    if (userIds.length > 0) {
      const memberships = await db
        .select({ organizationId: member.organizationId })
        .from(member)
        .where(inArray(member.userId, userIds));
      const organizationIds = memberships.map((row) => row.organizationId);
      if (organizationIds.length > 0) {
        await db.delete(organization).where(inArray(organization.id, organizationIds));
      }
      await db.delete(user).where(inArray(user.id, userIds));
    }
    if (used.size > 0) {
      await db
        .delete(rateLimit)
        .where(or(...[...used].map((ip) => like(rateLimit.key, `${ip}|%`))));
    }
    await db.$client.end();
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
      const response = await register();
      registered.push(response.status);
    }
    assert.deepEqual(registered.slice(10), [429]);
    assert.ok(registered.slice(0, 10).every((status) => status < 300));
    await db.delete(oauthClient).where(eq(oauthClient.name, "Rate limited client"));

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
      const response = await token();
      exchanged.push(response.status);
    }
    assert.ok(exchanged.slice(0, 60).every((status) => status !== 429));
    assert.equal(exchanged[60], 429);
  });

  test("behind a trusted proxy, the counter is the address the proxy saw", async () => {
    const { cookie, email } = await signUp();
    // The proxy's own hop is skipped: the client is keyed, not the proxy.
    const client = freshIp();
    await send("/list-sessions", { cookie, forwardedFor: `${client}, 10.0.0.5` });
    assert.equal(await counted(client, "/list-sessions"), true);
    assert.equal(await counted("10.0.0.5", "/list-sessions"), false);

    // A client rotating the X-Forwarded-For it sends still lands in one bucket: the proxy appends
    // the address it saw, and that is what counts.
    const seen: number[] = [];
    const real = freshIp();
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const response = await send("/sign-in/email", {
        body: { email, password: "wrong-password" },
        forwardedFor: `${freshIp()}, ${real}, 10.0.0.5`,
      });
      seen.push(response.status);
    }
    assert.deepEqual(seen, [...Array.from({ length: 10 }, () => 401), 429]);

    // With no proxy hop, a single X-Forwarded-For is still taken at its word: it varies with
    // whatever the client sends (why a directly exposed server needs a proxy in front).
    const claimed = freshIp();
    await send("/list-sessions", { cookie, forwardedFor: claimed });
    assert.equal(await counted(claimed, "/list-sessions"), true);
  });
});

/** `AUTH_CLIENT_IP_HEADER` as the environment parses it. */
const clientIpHeader = (value: string) =>
  parseEnv({ AUTH_CLIENT_IP_HEADER: value }).AUTH_CLIENT_IP_HEADER;

describe("client IP settings", () => {
  test("AUTH_CLIENT_IP_HEADER: blank is unset, a name is lowercased, anything else is refused", () => {
    const header = clientIpHeader;
    assert.equal(header(""), undefined);
    assert.equal(header("   "), undefined);
    assert.equal(parseEnv({}).AUTH_CLIENT_IP_HEADER, undefined);
    assert.equal(header("X-Real-IP"), "x-real-ip");
    assert.equal(header(" cf-connecting-ip "), "cf-connecting-ip");
    assert.throws(() => header("a b"), /one header name/u);
  });

  test("a configured header or proxy list is used as given, and isn't spoofable", () => {
    assert.deepEqual(clientIpConfig({ header: "x-real-ip", trustedProxies: [], vercel: true }), {
      ipAddress: { ipAddressHeaders: ["x-real-ip"] },
      spoofable: false,
    });
    assert.deepEqual(
      clientIpConfig({ header: undefined, trustedProxies: ["10.0.0.0/8"], vercel: false }),
      { ipAddress: { trustedProxies: ["10.0.0.0/8"] }, spoofable: false },
    );
    assert.deepEqual(
      clientIpConfig({ header: "cf-connecting-ip", trustedProxies: ["::1"], vercel: false }),
      {
        ipAddress: { ipAddressHeaders: ["cf-connecting-ip"], trustedProxies: ["::1"] },
        spoofable: false,
      },
    );
  });

  test("Vercel's headers by default on Vercel; elsewhere X-Forwarded-For, flagged spoofable", () => {
    assert.deepEqual(clientIpConfig({ header: undefined, trustedProxies: [], vercel: true }), {
      ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for"] },
      spoofable: false,
    });
    assert.deepEqual(clientIpConfig({ header: undefined, trustedProxies: [], vercel: false }), {
      ipAddress: {},
      spoofable: true,
    });
  });
});

describe("configured origins", () => {
  test("BETTER_AUTH_URL and EVE_ORIGIN: blank is unset, a URL is its origin, a bare host is https", (t) => {
    const warn = t.mock.method(console, "warn", () => null);
    for (const key of ["BETTER_AUTH_URL", "EVE_ORIGIN"] as const) {
      const parsed = (value: string) => parseEnv({ [key]: value })[key];
      assert.equal(parseEnv({})[key], undefined);
      assert.equal(parsed(""), undefined);
      assert.equal(parsed("  "), undefined);
      assert.equal(parsed("http://localhost:3300/"), "http://localhost:3300");
      assert.equal(parsed(" https://CRM.example.com:443/api/auth "), "https://crm.example.com");
      assert.equal(parsed("crm.example.com"), "https://crm.example.com");
      assert.equal(parsed("crm.example.com:8443/"), "https://crm.example.com:8443");
      assert.equal(warn.mock.callCount(), 0);
    }
  });

  test("an origin that isn't an http(s) URL reads as unset and warns, never failing a build or boot", (t) => {
    const warn = t.mock.method(console, "warn", () => null);
    for (const value of ["ftp://crm.example.com", "https://", "crm example.com"]) {
      assert.equal(parseEnv({ BETTER_AUTH_URL: value }).BETTER_AUTH_URL, undefined);
    }
    assert.equal(warn.mock.callCount(), 3);
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /ignoring BETTER_AUTH_URL/u);
  });
});
