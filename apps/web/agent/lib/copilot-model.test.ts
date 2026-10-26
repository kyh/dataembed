import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, mock, test } from "node:test";

import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";

/**
 * The database cases log the copilot's database client in as a throwaway role that may read
 * memberships (`member`, `user`, `organization`) but not `ai_settings`, so the membership check
 * passes and loading the AI settings fails the way a database error does. The client reads
 * POSTGRES_URL when it loads (the app's test script sets a placeholder), hence the dynamic
 * import after pointing it at that role. POSTGRES_URL then goes back to the test database's own
 * login, which the managed pool used for setup opens on when it is first used.
 */
const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";
/** Hex only, so both are safe to write into the role's DDL. */
const probeRole = `copilot_probe_${randomBytes(6).toString("hex")}`;
const probePassword = randomBytes(16).toString("hex");
if (databaseUrl) {
  const url = new URL(databaseUrl);
  url.username = probeRole;
  url.password = probePassword;
  process.env.POSTGRES_URL = url.toString();
}

const { AI_SETTINGS_FAILED_MESSAGE, contextWindowFor, sessionModel, stepModel } =
  await import("./copilot-model");

if (databaseUrl) {
  process.env.POSTGRES_URL = databaseUrl;
}

describe("contextWindowFor", () => {
  test("Claude models have 200k tokens", () => {
    assert.equal(contextWindowFor("anthropic", "claude-sonnet-4-5"), 200_000);
    assert.equal(contextWindowFor("anthropic", "claude-3-5-haiku-20241022"), 200_000);
    assert.equal(contextWindowFor("anthropic", " Claude-Opus-4-1 "), 200_000);
  });

  test("recent OpenAI models have 128k", () => {
    for (const id of [
      "gpt-4o",
      "gpt-4o-mini",
      "gpt-4.1",
      "gpt-4.1-nano",
      "gpt-4-turbo",
      "gpt-4-turbo-2024-04-09",
      "gpt-5",
      "gpt-5-mini",
      "o1",
      "o3-mini",
      "o4-mini",
    ]) {
      assert.equal(contextWindowFor("openai", id), 128_000, id);
    }
  });

  test("small OpenAI models get their own, smaller windows", () => {
    assert.equal(contextWindowFor("openai", "gpt-4"), 8192);
    assert.equal(contextWindowFor("openai", "gpt-4-0613"), 8192);
    assert.equal(contextWindowFor("openai", "gpt-3.5-turbo"), 16_385);
    assert.equal(contextWindowFor("openai", "gpt-3.5-turbo-0125"), 16_385);
  });

  test("an id the table doesn't know gets 32k", () => {
    assert.equal(contextWindowFor("openai", "gpt-4-32k"), 32_000);
    assert.equal(contextWindowFor("openai", "my-fine-tune"), 32_000);
    assert.equal(contextWindowFor("anthropic", "some-future-model"), 32_000);
    // A Claude id under the OpenAI provider isn't a Claude model there.
    assert.equal(contextWindowFor("openai", "claude-sonnet-4-5"), 32_000);
  });
});

/** The error `work` rejects with; fails the test when it resolves. */
const rejectionOf = async (work: Promise<unknown>): Promise<Error> => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Error);
    return error;
  }
  return assert.fail("the call should have been refused");
};

describe("AI settings that can't be loaded", { skip }, async () => {
  const { COPILOT_AUTHENTICATOR } = await import("@repo/service/agent-tools/copilot-auth");
  const { db } = await import("@repo/db/drizzle-client");
  const { closeManagedPool, getManagedPool } = await import("@repo/service/datasource/pool-cache");

  const organizationId = randomUUID();
  const userId = randomUUID();
  const caller: CopilotCaller = {
    attributes: { organizationId, threadId: randomUUID() },
    authenticator: COPILOT_AUTHENTICATOR,
    principalId: userId,
    principalType: "user",
  };

  before(async () => {
    const admin = getManagedPool();
    // BYPASSRLS: the tables have row-level security, which the app's own login bypasses too.
    await admin.unsafe(`CREATE ROLE ${probeRole} LOGIN BYPASSRLS PASSWORD '${probePassword}'`);
    await admin.unsafe(`GRANT USAGE ON SCHEMA public TO ${probeRole}`);
    await admin.unsafe(
      `GRANT SELECT ON public.member, public."user", public.organization TO ${probeRole}`,
    );
    await admin`INSERT INTO public."user" (id, name, email, email_verified, created_at, updated_at)
      VALUES (${userId}, 'Probe', ${`${userId}@example.com`}, false, now(), now())`;
    await admin`INSERT INTO public.organization (id, name, slug, created_at)
      VALUES (${organizationId}, 'Probe workspace', ${`test-${organizationId}`}, now())`;
    await admin`INSERT INTO public.member (id, organization_id, user_id, role, created_at)
      VALUES (${randomUUID()}, ${organizationId}, ${userId}, 'owner', now())`;
  });

  after(async () => {
    // The copilot's connections are logged in as the role: close them before dropping it.
    await db.$client.end({ timeout: 2 });
    const admin = getManagedPool();
    await admin`DELETE FROM public.organization WHERE id = ${organizationId}`;
    await admin`DELETE FROM public."user" WHERE id = ${userId}`;
    const roles = await admin`SELECT 1 FROM pg_roles WHERE rolname = ${probeRole}`;
    if (roles.length > 0) {
      await admin.unsafe(`DROP OWNED BY ${probeRole}`);
      await admin.unsafe(`DROP ROLE ${probeRole}`);
    }
    await closeManagedPool();
  });

  test("model selection fails in safe words, logging the cause", async () => {
    const logged = mock.method(console, "error", () => null);
    try {
      for (const selectModel of [stepModel, sessionModel]) {
        const rejected = await rejectionOf(selectModel(caller));
        assert.equal(rejected.message, AI_SETTINGS_FAILED_MESSAGE);
        assert.equal(rejected.cause, undefined);
        assert.doesNotMatch(rejected.message, /failed query/iu);
      }
      // Both got past the membership check and failed on the settings, as a database error.
      assert.equal(logged.mock.callCount(), 2);
      for (const call of logged.mock.calls) {
        const [label, cause] = call.arguments;
        assert.equal(label, "[copilot] couldn't load AI settings");
        assert.ok(cause instanceof Error);
        assert.match(cause.message, /Failed query/u);
        assert.match(String(cause.cause), /permission denied for table ai_settings/u);
      }
    } finally {
      logged.mock.restore();
    }
  });
});
