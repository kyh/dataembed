// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/github-env";

import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";
import type { TestContext } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { dbSuiteSkip } from "../testing/db-suite";
import { authFetch } from "../testing/oauth";
import { cookieOf, removePeople, sessionOf } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import { getAuth } from "./auth";

/**
 * "Continue with GitHub" through better-auth's real routes and our database, with GitHub's three
 * endpoints stood in for: the sign-in works, and the token GitHub issues is stored encrypted, as
 * the Privacy Policy says.
 */

interface GitHubPerson {
  email: string;
  id: number;
  name: string;
}

const newGitHubPerson = (name: string): GitHubPerson => ({
  email: `${randomUUID()}@example.com`,
  id: randomInt(1, 2 ** 31),
  name,
});

/** Answers as GitHub does for `person`, with `token` as the access token it issues. */
const standInForGitHub = (t: TestContext, person: GitHubPerson, token: string) =>
  t.mock.method(globalThis, "fetch", (url: string | URL) => {
    switch (String(url)) {
      case "https://github.com/login/oauth/access_token": {
        return Promise.resolve(
          Response.json({
            access_token: token,
            scope: "read:user,user:email",
            token_type: "bearer",
          }),
        );
      }
      case "https://api.github.com/user": {
        return Promise.resolve(
          Response.json({ email: person.email, id: person.id, login: "octo", name: person.name }),
        );
      }
      case "https://api.github.com/user/emails": {
        return Promise.resolve(
          Response.json([{ email: person.email, primary: true, verified: true }]),
        );
      }
      default: {
        throw new Error(`A GitHub sign-in made an unexpected request: ${String(url)}`);
      }
    }
  });

const signInStartedSchema = z.object({ url: z.string() });

/** The whole sign-in: the redirect to GitHub, then GitHub's redirect back. */
const continueWithGitHub = async (t: TestContext, person: GitHubPerson, token: string) => {
  standInForGitHub(t, person, token);
  const started = await authFetch("/sign-in/social", {
    body: JSON.stringify({ callbackURL: "/workspaces", provider: "github" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(started.status, 200);
  const { url } = signInStartedSchema.parse(await started.json());
  const state = new URL(url).searchParams.get("state");
  assert.ok(state);
  const back = await authFetch(
    `/callback/github?code=the-code&state=${encodeURIComponent(state)}`,
    { headers: cookieOf(started) },
  );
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
