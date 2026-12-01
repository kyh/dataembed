import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { z } from "zod";

import { ENV_KEYS, parseEnv, PLATFORM_ENV_KEYS } from "./env.ts";

const READ_BY_TURBO = ["CI"];

const turboSchema = z.object({
  globalEnv: z.array(z.string()),
  globalPassThroughEnv: z.array(z.string()),
});

const repoFile = (name: string) =>
  readFileSync(new URL(`../../../${name}`, import.meta.url), "utf-8");

const exampleKeys = (text: string) =>
  text.split("\n").flatMap((line) => {
    const key = /^(?:# )?(?<key>[A-Z][A-Z\d_]*)=/u.exec(line)?.groups?.key;

    return key === undefined ? [] : [key];
  });

const clientIpHeader = (value: string) =>
  parseEnv({ AUTH_CLIENT_IP_HEADER: value }).AUTH_CLIENT_IP_HEADER;

const parseAuthUrl = (value: string) => parseEnv({ BETTER_AUTH_URL: value }).BETTER_AUTH_URL;

describe("env", () => {
  test("OPERATOR_EMAILS: a lower-cased set, empty when unset, anything not an email refused", () => {
    const operators = parseEnv({ OPERATOR_EMAILS: " Ada@Example.com, bo@example.com ,," });
    assert.deepEqual([...operators.OPERATOR_EMAILS], ["ada@example.com", "bo@example.com"]);
    assert.equal(parseEnv({}).OPERATOR_EMAILS.size, 0);
    assert.equal(parseEnv({ OPERATOR_EMAILS: " " }).OPERATOR_EMAILS.size, 0);
    assert.throws(() => parseEnv({ OPERATOR_EMAILS: "ada@example.com, not-an-email" }));
  });

  test("a blank secret reads as unset, so its feature stays off", () => {
    const blank = parseEnv({ AI_GATEWAY_API_KEY: "", CRON_SECRET: "  " });
    assert.equal(blank.CRON_SECRET, undefined);
    assert.equal(blank.AI_GATEWAY_API_KEY, undefined);
    assert.equal(parseEnv({ CRON_SECRET: "s3cret" }).CRON_SECRET, "s3cret");
  });

  test("AUTH_CLIENT_IP_HEADER: blank is unset, a name is lowercased, anything else is refused", () => {
    assert.equal(clientIpHeader(""), undefined);
    assert.equal(clientIpHeader("   "), undefined);
    assert.equal(parseEnv({}).AUTH_CLIENT_IP_HEADER, undefined);
    assert.equal(clientIpHeader("X-Real-IP"), "x-real-ip");
    assert.equal(clientIpHeader(" cf-connecting-ip "), "cf-connecting-ip");
    assert.throws(() => clientIpHeader("a b"), /one header name/u);
  });

  test("BETTER_AUTH_URL: blank is unset, a URL is its origin, anything else is refused", () => {
    assert.equal(parseEnv({}).BETTER_AUTH_URL, undefined);
    assert.equal(parseAuthUrl(""), undefined);
    assert.equal(parseAuthUrl("  "), undefined);
    assert.equal(parseAuthUrl("http://localhost:3300/"), "http://localhost:3300");
    assert.equal(parseAuthUrl(" https://CRM.example.com:443/api/auth "), "https://crm.example.com");
    assert.throws(() => parseAuthUrl("ftp://crm.example.com"), /Invalid URL/u);
    assert.throws(() => parseAuthUrl("crm.example.com"), /Invalid URL/u);
  });

  test("a blank platform or connection value reads as unset", () => {
    const blank = parseEnv({
      NODE_ENV: "",
      POSTGRES_URL_NON_POOLING: " ",
      VERCEL: "",
      VERCEL_URL: "",
    });

    assert.deepEqual(
      [blank.NODE_ENV, blank.POSTGRES_URL_NON_POOLING, blank.VERCEL, blank.VERCEL_URL],
      [undefined, undefined, undefined, undefined],
    );
    assert.equal(parseEnv({ PORT: " 3100 " }).PORT, "3100");
    assert.throws(() => parseEnv({ PORT: "http" }), /PORT must be a port number/u);
  });

  test("turbo.json and .env.example name every key env.ts reads, and nothing else", () => {
    const turbo = turboSchema.parse(JSON.parse(repoFile("turbo.json")));
    assert.deepEqual(turbo.globalEnv.toSorted(), ENV_KEYS.toSorted());
    assert.deepEqual(
      turbo.globalPassThroughEnv.toSorted(),
      [...PLATFORM_ENV_KEYS, ...READ_BY_TURBO].toSorted(),
    );
    assert.deepEqual(exampleKeys(repoFile(".env.example")).toSorted(), ENV_KEYS.toSorted());
  });
});
