// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/github-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";
import type { TestContext } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { dbSuiteSkip } from "../testing/db-suite";
import type { GitHubPerson } from "../testing/github";
import { newGitHubPerson, signInWithGitHub } from "../testing/github";
import { cookieOf, removePeople, sessionOf } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { getAuth } from "./auth";

/**
 * "Continue with GitHub" through better-auth's real routes and our database, with GitHub's three
 * endpoints stood in for: the sign-in works, and the token GitHub issues is stored encrypted, as
 * the Privacy Policy says.
 */

/** The whole sign-in, which lands where it started: the redirect to GitHub, then back. */
const continueWithGitHub = async (t: TestContext, person: GitHubPerson, token: string) => {
  const back = await signInWithGitHub(t, person, token);
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), "/workspaces");
  return { headers: cookieOf(back) };
};

const githubAccountOf = (userId: string) =>
  db.query.account.findFirst({ where: { providerId: "github", userId } });

describe("signing in with GitHub", { skip: dbSuiteSkip }, () => {
  const people: string[] = [];

  after(async () => {
    await removePeople(people);
    await closeTestPools();
  });

  test("starts a session and stores GitHub's token encrypted, for each sign-in", async (t) => {
    const github = newGitHubPerson("Grace Hopper");
    const firstToken = `gho_${randomUUID()}`;
    const firstVisit = await continueWithGitHub(t, github, firstToken);
    const { user } = await sessionOf(firstVisit);
    people.push(user.id);
    assert.equal(user.email, github.email);
    assert.equal(user.name, github.name);

    const stored = await githubAccountOf(user.id);
    assert.ok(stored?.accessToken);
    assert.ok(!stored.accessToken.includes("gho_"), "the token is stored as it was issued");
    const read = await getAuth().api.getAccessToken({
      body: { accountId: stored.id },
      headers: firstVisit.headers,
    });
    assert.equal(read.accessToken, firstToken);

    t.mock.restoreAll();
    const secondToken = `gho_${randomUUID()}`;
    const secondVisit = await continueWithGitHub(t, github, secondToken);
    const { user: same } = await sessionOf(secondVisit);
    assert.equal(same.id, user.id);
    const replaced = await githubAccountOf(user.id);
    assert.ok(replaced?.accessToken);
    assert.notEqual(replaced.accessToken, stored.accessToken);
    assert.ok(!replaced.accessToken.includes("gho_"), "the new token is stored as it was issued");
  });
});
