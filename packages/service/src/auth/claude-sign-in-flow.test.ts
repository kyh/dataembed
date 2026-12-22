import "../testing/claude-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";
import type { TestContext } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { newClaudePerson, signInWithClaude } from "../testing/claude.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { cookieOf, removePeople, sessionOf } from "../testing/people.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { getAuth } from "./auth.ts";

const continueWithClaude = async (
  t: TestContext,
  person: ReturnType<typeof newClaudePerson>,
  token: string,
) => {
  const back = await signInWithClaude(t, person, token);
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), "/workspaces");

  return { headers: cookieOf(back) };
};

const claudeAccountOf = (userId: string) =>
  db.query.accounts.findFirst({ where: { providerId: "claude", userId } });

describe("signing in with Claude", { skip: dbSuiteSkip }, () => {
  const people: string[] = [];

  after(async () => {
    await removePeople(people);
    await closeTestPools();
  });

  test("starts a session and stores Claude's token encrypted, for each sign-in", async (t) => {
    const person = newClaudePerson("Grace Hopper");
    const firstToken = `claude-token-${randomUUID()}`;
    const firstVisit = await continueWithClaude(t, person, firstToken);
    const { user } = await sessionOf(firstVisit);
    people.push(user.id);
    assert.equal(user.email, person.email);
    assert.equal(user.name, person.name);

    const stored = await claudeAccountOf(user.id);
    assert.ok(
      stored !== undefined &&
        stored.accessToken !== undefined &&
        stored.accessToken !== null &&
        stored.accessToken !== "",
    );
    assert.ok(
      !stored.accessToken.includes("claude-token-"),
      "the token is stored as it was issued",
    );

    const read = await getAuth().api.getAccessToken({
      body: { accountId: stored.id },
      headers: firstVisit.headers,
    });

    assert.equal(read.accessToken, firstToken);

    t.mock.restoreAll();
    const secondToken = `claude-token-${randomUUID()}`;
    const secondVisit = await continueWithClaude(t, person, secondToken);
    const { user: same } = await sessionOf(secondVisit);
    assert.equal(same.id, user.id);
    const replaced = await claudeAccountOf(user.id);
    assert.ok(
      replaced !== undefined &&
        replaced.accessToken !== undefined &&
        replaced.accessToken !== null &&
        replaced.accessToken !== "",
    );
    assert.notEqual(replaced.accessToken, stored.accessToken);
    assert.ok(
      !replaced.accessToken.includes("claude-token-"),
      "the new token is stored as it was issued",
    );
  });
});
