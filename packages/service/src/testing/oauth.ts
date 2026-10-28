/**
 * Test-only: an MCP client's OAuth sign-in, driven through better-auth's handler in-process the
 * way a client and the person's browser drive it over HTTP — registration, authorize, the
 * workspace picker's pick and continue, consent, and the token exchange. Not imported by
 * application code.
 */
import { createHash, randomBytes } from "node:crypto";

import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { APP_URL } from "../auth/app-url";
import { auth } from "../auth/auth";
import { MCP_RESOURCE } from "../oauth/oauth-auth";
import { asPerson } from "./people";

export const REDIRECT_URI = "http://127.0.0.1:53682/callback";

/** Every scope the MCP server's challenge lists: what an MCP client asks for. */
export const EVERY_SCOPE =
  "records:read records:write schema:read schema:write plugins:run settings:manage team:manage credentials:manage workspace:delete offline_access";

/**
 * Clears the OAuth endpoints' rate-limit counters of requests without a client IP (in-process
 * requests carry none, so they share one bucket per path), so a suite isn't limited by the
 * requests of the ones before it.
 */
export const resetOAuthRateLimits = () =>
  db.delete(rateLimit).where(like(rateLimit.key, "no-trusted-ip|/oauth2/%"));

/** Headers in any of the shapes `new Headers()` takes. */
type HeadersLike = ConstructorParameters<typeof Headers>[0];

/** A request to better-auth's handler, as a browser or a client sends it. */
export const authFetch = (
  path: string,
  init: { body?: RequestInit["body"]; headers?: HeadersLike; method?: string } = {},
) => {
  const headers = new Headers(init.headers);
  headers.set("origin", APP_URL);
  return auth.handler(
    new Request(`${APP_URL}/api/auth${path}`, { ...init, headers, method: init.method ?? "GET" }),
  );
};

const jsonHeaders = (person: { headers: Headers }) => {
  const headers = new Headers();
  headers.set("content-type", "application/json");
  headers.set("accept", "application/json");
  const cookie = person?.headers.get("cookie");
  if (cookie) {
    headers.set("cookie", cookie);
  }
  return headers;
};

const clientSchema = z.object({ application_type: z.string().optional(), client_id: z.string() });

/** Registers a public client (RFC 7591) with these redirect URIs; the response as JSON. */
export const registerClient = (redirectUris: readonly string[] = [REDIRECT_URI]) =>
  authFetch("/oauth2/register", {
    body: JSON.stringify({
      client_name: "Test MCP client",
      grant_types: ["authorization_code", "refresh_token"],
      redirect_uris: redirectUris,
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

/** A registered client's id (failing loudly when registration fails). */
export const newClientId = async () => {
  const response = await registerClient();
  const body: unknown = await response.json();
  if (response.status >= 300) {
    throw new Error(`Registration failed: ${JSON.stringify(body)}`);
  }
  return clientSchema.parse(body).client_id;
};

export const parseClient = async (response: Response) => clientSchema.parse(await response.json());

const redirectSchema = z.object({ redirect: z.literal(true), url: z.string() });

/** Where an OAuth step sends the browser next: one of the flow's pages, or the app's callback. */
export const nextUrl = async (response: Response) => {
  const body: unknown = await response.json();
  const parsed = redirectSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error(`Expected a redirect, got ${response.status} ${JSON.stringify(body)}`);
  }
  return parsed.data.url;
};

/** The signed query of a page the flow redirected to (`/oauth/consent?…`). */
export const queryOf = (url: string) => url.slice(url.indexOf("?") + 1);

/** An authorization in progress: its PKCE verifier and the client it is for. */
export interface Authorization {
  clientId: string;
  verifier: string;
}

/** Starts an authorization as the person's browser: where it lands (picker, consent, or app). */
export const authorize = async (
  person: { headers: Headers },
  { clientId, prompt, scope = EVERY_SCOPE }: { clientId: string; prompt?: string; scope?: string },
): Promise<Authorization & { url: string }> => {
  const verifier = randomBytes(32).toString("base64url");
  const params = new URLSearchParams({
    client_id: clientId,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    redirect_uri: REDIRECT_URI,
    resource: MCP_RESOURCE,
    response_type: "code",
    scope,
    state: "test-state",
  });
  if (prompt !== undefined) {
    params.set("prompt", prompt);
  }
  const response = await authFetch(`/oauth2/authorize?${params}`, {
    headers: jsonHeaders(person),
  });
  return { clientId, url: await nextUrl(response), verifier };
};

/** The picker's continue (after a pick, or not): where the browser goes next. */
export const continueAuthorization = (person: { headers: Headers }, pageUrl: string) =>
  authFetch("/oauth2/continue", {
    body: JSON.stringify({ oauth_query: queryOf(pageUrl), postLogin: true }),
    headers: jsonHeaders(person),
    method: "POST",
  });

/** Picks the workspace on the picker, as the page does. */
export const pickWorkspace = (person: { headers: Headers }, organizationId: string) =>
  asPerson(person).connectedApps.pickWorkspace({ workspace: organizationId });

/** The consent endpoint's body: without a scope, the provider grants everything the app asked for. */
interface ConsentAnswer {
  accept: boolean;
  oauth_query: string;
  scope?: string;
}

/** The consent page's answer: the scopes ticked, for the workspace the page showed. */
export const giveConsent = (
  person: { headers: Headers },
  consentUrl: string,
  consent: { accept?: boolean; scope?: string; workspace: string | null },
) => {
  const body: ConsentAnswer = {
    accept: consent.accept ?? true,
    oauth_query: queryOf(consentUrl),
  };
  if (consent.scope !== undefined) {
    body.scope = consent.scope;
  }
  const headers = jsonHeaders(person);
  if (consent.workspace !== null) {
    headers.set(WORKSPACE_HEADER, consent.workspace);
  }
  return authFetch("/oauth2/consent", { body: JSON.stringify(body), headers, method: "POST" });
};

const tokensSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  scope: z.string(),
});

/** Exchanges the code the app received for tokens, as the app does. */
export const exchangeCode = async (authorization: Authorization, callbackUrl: string) => {
  const code = new URL(callbackUrl).searchParams.get("code");
  if (!code) {
    throw new Error(`No code in ${callbackUrl}`);
  }
  const response = await authFetch("/oauth2/token", {
    body: new URLSearchParams({
      client_id: authorization.clientId,
      code,
      code_verifier: authorization.verifier,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
      resource: MCP_RESOURCE,
    }),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
  const body: unknown = await response.json();
  if (response.status !== 200) {
    throw new Error(`Token exchange failed: ${JSON.stringify(body)}`);
  }
  return tokensSchema.parse(body);
};

/**
 * Connects an app for the person in `organizationId` with the scopes they tick: the whole flow,
 * picking the workspace when the person has several. Returns the app's tokens.
 */
export const connectApp = async (
  person: { headers: Headers },
  { organizationId, scope }: { organizationId: string; scope: string },
  clientId?: string,
) => {
  const authorization = await authorize(person, { clientId: clientId ?? (await newClientId()) });
  let { url } = authorization;
  if (url.startsWith("/oauth/workspace")) {
    await pickWorkspace(person, organizationId);
    url = await nextUrl(await continueAuthorization(person, url));
  }
  if (!url.startsWith("/oauth/consent")) {
    throw new Error(`Expected the consent page, got ${url}`);
  }
  const callback = await nextUrl(
    await giveConsent(person, url, { scope, workspace: organizationId }),
  );
  return { clientId: authorization.clientId, ...(await exchangeCode(authorization, callback)) };
};
