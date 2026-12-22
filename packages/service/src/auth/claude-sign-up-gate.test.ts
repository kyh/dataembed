import "../testing/claude-env.ts";
import "../testing/invite-only-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { db } from "@repo/db/drizzle-client";

import { newClaudePerson, signInWithClaude } from "../testing/claude.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";

describe("signing up with Claude while sign-up is invite-only", { skip: dbSuiteSkip }, () => {
  after(async () => {
    await closeTestPools();
  });

  test("sends anyone not let in to the register page, and makes no account", async (t) => {
    const person = newClaudePerson("Turned Away");
    const back = await signInWithClaude(t, person, randomUUID());
    assert.equal(back.status, 302);

    const landing = new URL(back.headers.get("location") ?? "", "http://localhost");
    assert.equal(landing.pathname, "/auth/register");
    assert.equal(landing.searchParams.get("error"), SIGN_UP_NOT_APPROVED);
    assert.equal(await db.query.users.findFirst({ where: { email: person.email } }), undefined);
  });
});
