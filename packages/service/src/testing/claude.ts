import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import type { TestContext } from "node:test";

import { z } from "zod";

import { CLAUDE_ISSUER } from "../auth/claude-sign-in.ts";
import { env } from "../env.ts";
import { authFetch } from "./oauth.ts";
import { cookieOf } from "./people.ts";

interface ClaudePerson {
  email: string;
  name: string;
  sub: string;
}

export const newClaudePerson = (name: string, email = `${randomUUID()}@example.com`) =>
  ({ email, name, sub: randomUUID() }) satisfies ClaudePerson;

const AUTHORIZATION_URL = "https://claude.example/oauth/authorize";
const KEYS_URL = "https://claude.example/keys";
const TOKEN_URL = "https://claude.example/oauth/token";

const KEY_ID = "claude-test-key";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

type Claims = Record<string, boolean | number | string | null | undefined>;

const encoded = (value: Claims) => Buffer.from(JSON.stringify(value)).toString("base64url");

const idTokenOf = (person: ClaudePerson, nonce: string | null) => {
  const now = Math.floor(Date.now() / 1000);

  const signed = [
    encoded({ alg: "RS256", kid: KEY_ID, typ: "JWT" }),
    encoded({
      ...person,
      aud: env.CLAUDE_CLIENT_ID,
      email_verified: true,
      exp: now + 300,
      iat: now,
      iss: CLAUDE_ISSUER,
      nonce,
    }),
  ].join(".");

  return `${signed}.${sign("sha256", Buffer.from(signed), privateKey).toString("base64url")}`;
};

const standInForClaude = (t: TestContext, tokensOf: () => Claims) =>
  t.mock.method(globalThis, "fetch", async (request: string | URL | Request) => {
    const url = request instanceof Request ? request.url : String(request);

    switch (url) {
      case `${CLAUDE_ISSUER}/.well-known/openid-configuration`: {
        return await Promise.resolve(
          Response.json({
            authorization_endpoint: AUTHORIZATION_URL,
            id_token_signing_alg_values_supported: ["RS256"],
            issuer: CLAUDE_ISSUER,
            jwks_uri: KEYS_URL,
            token_endpoint: TOKEN_URL,
          }),
        );
      }

      case KEYS_URL: {
        return await Promise.resolve(
          Response.json({
            keys: [{ ...publicKey.export({ format: "jwk" }), alg: "RS256", kid: KEY_ID }],
          }),
        );
      }

      case TOKEN_URL: {
        return await Promise.resolve(Response.json(tokensOf()));
      }

      default: {
        throw new Error(`A Claude sign-in made an unexpected request: ${url}`);
      }
    }
  });

const signInStartedSchema = z.object({ url: z.string() });

/** Signs `person` in with Claude, which issues them `token`, and answers with the redirect back. */
export const signInWithClaude = async (t: TestContext, person: ClaudePerson, token: string) => {
  let nonce: string | null = null;

  standInForClaude(t, () => ({
    access_token: token,
    expires_in: 3600,
    id_token: idTokenOf(person, nonce),
    token_type: "bearer",
  }));

  const started = await authFetch("/sign-in/social", {
    body: JSON.stringify({ callbackURL: "/workspaces", provider: "claude" }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  if (started.status !== 200) {
    throw new Error(`Starting a Claude sign-in failed with ${started.status}.`);
  }

  const { searchParams } = new URL(signInStartedSchema.parse(await started.json()).url);
  nonce = searchParams.get("nonce");

  const answer = new URLSearchParams({
    code: "the-code",
    iss: CLAUDE_ISSUER,
    state: searchParams.get("state") ?? "",
  });

  return await authFetch(`/callback/claude?${answer.toString()}`, { headers: cookieOf(started) });
};
