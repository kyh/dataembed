import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { z } from "zod";

import { ENV_KEYS, parseEnv } from "./env";

/**
 * Keys outside env.ts that turbo must still pass to tasks: our database's URL, which `@repo/db`
 * reads raw, and the port, which the platform sets.
 */
const TURBO_ONLY = ["POSTGRES_URL", "PORT"];
/** Keys outside env.ts that .env.example documents: our database's, for `@repo/db` and drizzle-kit. */
const EXAMPLE_ONLY = ["POSTGRES_URL", "POSTGRES_URL_NON_POOLING"];

const turboSchema = z.object({ globalEnv: z.array(z.string()) });

const repoFile = (name: string) =>
  readFileSync(new URL(`../../../${name}`, import.meta.url), "utf-8");

/** The keys .env.example assigns, set or commented out. */
const exampleKeys = (text: string) =>
  text.split("\n").flatMap((line) => {
    const key = /^(?:# )?(?<key>[A-Z][A-Z\d_]*)=/u.exec(line)?.groups?.key;
    return key === undefined ? [] : [key];
  });

describe("env", () => {
  test("OPERATOR_EMAILS: a lower-cased set, empty when unset, anything not an email refused", () => {
    const operators = parseEnv({ OPERATOR_EMAILS: " Ada@Example.com, bo@example.com ,," });
    assert.deepEqual([...operators.OPERATOR_EMAILS], ["ada@example.com", "bo@example.com"]);
    assert.equal(parseEnv({}).OPERATOR_EMAILS.size, 0);
    assert.equal(parseEnv({ OPERATOR_EMAILS: " " }).OPERATOR_EMAILS.size, 0);
    assert.throws(() => parseEnv({ OPERATOR_EMAILS: "ada@example.com, not-an-email" }));
  });

  test("a blank secret reads as unset, so its feature stays off", () => {
    const blank = parseEnv({ ANTHROPIC_WEBHOOK_SIGNING_KEY: "", CRON_SECRET: "  " });
    assert.equal(blank.CRON_SECRET, undefined);
    assert.equal(blank.ANTHROPIC_WEBHOOK_SIGNING_KEY, undefined);
    assert.equal(parseEnv({ CRON_SECRET: "s3cret" }).CRON_SECRET, "s3cret");
  });

  test("AGENT_MCP_ORIGIN is an origin", () => {
    const { AGENT_MCP_ORIGIN } = parseEnv({ AGENT_MCP_ORIGIN: "https://dev.example.com/api/" });
    assert.equal(AGENT_MCP_ORIGIN, "https://dev.example.com");
  });

  // turbo passes a key set in the real environment (CI, Vercel) to a task only when globalEnv
  // lists it, and .env.example is the one list of keys a deployer reads.
  test("turbo.json's globalEnv and .env.example name every key env.ts reads, and nothing else", () => {
    const { globalEnv } = turboSchema.parse(JSON.parse(repoFile("turbo.json")));
    assert.deepEqual(globalEnv.toSorted(), [...ENV_KEYS, ...TURBO_ONLY].toSorted());
    assert.deepEqual(
      exampleKeys(repoFile(".env.example")).toSorted(),
      [...ENV_KEYS, ...EXAMPLE_ONLY].toSorted(),
    );
  });
});
