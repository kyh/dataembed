// GitHub's three endpoints are stood in for (`fetch` mocked); import `./github-env` first.
import { randomInt, randomUUID } from "node:crypto";
import type { TestContext } from "node:test";

import { z } from "zod";

import { authFetch } from "./oauth";
import { cookieOf } from "./people";

export interface GitHubPerson {
  email: string;
  id: number;
  name: string;
}

export const newGitHubPerson = (
  name: string,
  email = `${randomUUID()}@example.com`,
): GitHubPerson => ({ email, id: randomInt(1, 2 ** 31), name });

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

export const signInWithGitHub = async (t: TestContext, person: GitHubPerson, token: string) => {
  standInForGitHub(t, person, token);
  const started = await authFetch("/sign-in/social", {
    body: JSON.stringify({ callbackURL: "/workspaces", provider: "github" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  if (started.status !== 200) {
    throw new Error(`Starting a GitHub sign-in failed with ${started.status}.`);
  }
  const { url } = signInStartedSchema.parse(await started.json());
  const state = new URL(url).searchParams.get("state");
  if (!state) {
    throw new Error("GitHub's authorization URL carries no state.");
  }
  return authFetch(`/callback/github?code=the-code&state=${encodeURIComponent(state)}`, {
    headers: cookieOf(started),
  });
};
