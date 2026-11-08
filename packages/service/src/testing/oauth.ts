/**
 * Test-only: an MCP client's OAuth sign-in, driven through better-auth's handler in-process the
 * way a client and the person's browser drive it over HTTP — registration, authorize, the
 * workspace picker's link (the authorization again, naming the workspace), consent, and the token
 * exchange (with a DPoP key's proof when the client holds one, RFC 9449). Not imported by
 * application code.
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { APP_URL } from "../auth/app-url";
import { getAuth } from "../auth/auth";
import { MCP_RESOURCE } from "../oauth/oauth-auth";
import { authorizeWithWorkspace, WORKSPACE_PARAM } from "../oauth/workspace-pick";

const REDIRECT_URI = "http://127.0.0.1:53682/callback";

/** Every scope the MCP server's challenge lists: what an MCP client asks for. */
const EVERY_SCOPE = "read write admin offline_access";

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
  return getAuth().handler(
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
const queryOf = (url: string) => url.slice(url.indexOf("?") + 1);

/** An authorization in progress: its PKCE verifier and the client it is for. */
export interface Authorization {
  clientId: string;
  verifier: string;
}

/**
 * Starts an authorization as the person's browser: where it lands (picker, consent, or app). A
 * `workspace` (slug) names the workspace in the request, as the picker's link does.
 */
export const authorize = async (
  person: { headers: Headers },
  {
    clientId,
    prompt,
    scope = EVERY_SCOPE,
    workspace,
  }: { clientId: string; prompt?: string; scope?: string; workspace?: string },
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
  if (workspace !== undefined) {
    params.set(WORKSPACE_PARAM, workspace);
  }
  const response = await authFetch(`/oauth2/authorize?${params}`, {
    headers: jsonHeaders(person),
  });
  return { clientId, url: await nextUrl(response), verifier };
};

/**
 * Picks a workspace on the picker (`pickerUrl`), as its link does: the authorization again, with
 * the workspace named (`authorizeWithWorkspace`). Where the browser goes next.
 */
export const pickWorkspace = async (
  person: { headers: Headers },
  pickerUrl: string,
  workspace: string,
) => {
  const link = authorizeWithWorkspace(queryOf(pickerUrl), workspace);
  const response = await authFetch(link.slice("/api/auth".length), {
    headers: jsonHeaders(person),
  });
  return await nextUrl(response);
};

/** The consent endpoint's body: without a scope, the provider grants everything the app asked for. */
interface ConsentAnswer {
  accept: boolean;
  oauth_query: string;
  scope?: string;
}

/** The consent page's answer: the scopes ticked, with the page's signed query. */
export const giveConsent = (
  person: { headers: Headers },
  consentUrl: string,
  consent: { accept?: boolean; oauth_query?: string; scope?: string },
) => {
  const body: ConsentAnswer = {
    accept: consent.accept ?? true,
    oauth_query: consent.oauth_query ?? queryOf(consentUrl),
  };
  if (consent.scope !== undefined) {
    body.scope = consent.scope;
  }
  return authFetch("/oauth2/consent", {
    body: JSON.stringify(body),
    headers: jsonHeaders(person),
    method: "POST",
  });
};

const tokensSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  scope: z.string(),
  token_type: z.string(),
});

/** A key an app holds for DPoP (RFC 9449): it signs a fresh proof for each request. */
interface DpopKey {
  /** A proof for one request (its method and URL), presenting `accessToken` when given (`ath`). */
  proof: (method: string, url: string, accessToken?: string) => string;
}

const base64url = (value: JsonObject) => Buffer.from(JSON.stringify(value)).toString("base64url");

const ecPublicJwkSchema = z.object({
  crv: z.string(),
  kty: z.string(),
  x: z.string(),
  y: z.string(),
});

/** A new P-256 DPoP key. */
export const dpopKey = (): DpopKey => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { crv, kty, x, y } = ecPublicJwkSchema.parse(publicKey.export({ format: "jwk" }));
  return {
    proof: (method, url, accessToken) => {
      const header = { alg: "ES256", jwk: { crv, kty, x, y }, typ: "dpop+jwt" };
      const claims: JsonObject = {
        htm: method,
        htu: url,
        iat: Math.floor(Date.now() / 1000),
        jti: randomUUID(),
      };
      if (accessToken !== undefined) {
        claims.ath = createHash("sha256").update(accessToken).digest("base64url");
      }
      const input = `${base64url(header)}.${base64url(claims)}`;
      const signature = sign("sha256", Buffer.from(input), {
        dsaEncoding: "ieee-p1363",
        key: privateKey,
      });
      return `${input}.${signature.toString("base64url")}`;
    },
  };
};

/** Where the provider's token endpoint is, as a DPoP proof names it. */
const TOKEN_URL = `${APP_URL}/api/auth/oauth2/token`;

/**
 * Exchanges the code the app received for tokens, as the app does: with a proof of its DPoP key
 * when it holds one, so the tokens are bound to that key.
 */
export const exchangeCode = async (
  authorization: Authorization,
  callbackUrl: string,
  dpop?: DpopKey,
) => {
  const code = new URL(callbackUrl).searchParams.get("code");
  if (!code) {
    throw new Error(`No code in ${callbackUrl}`);
  }
  const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
  if (dpop) {
    headers.set("dpop", dpop.proof("POST", TOKEN_URL));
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
    headers,
    method: "POST",
  });
  const body: unknown = await response.json();
  if (response.status !== 200) {
    throw new Error(`Token exchange failed: ${JSON.stringify(body)}`);
  }
  return tokensSchema.parse(body);
};

/** The slug of the workspace `organizationId`, as the picker names it. */
const slugOf = async (organizationId: string) => {
  const found = await db.query.organization.findFirst({
    columns: { slug: true },
    where: { id: organizationId },
  });
  if (!found) {
    throw new Error(`No workspace ${organizationId}.`);
  }
  return found.slug;
};

/**
 * Connects an app for the person in `organizationId` with the scopes the consent posts: the whole
 * flow, picking the workspace when the person has several. Returns the app's tokens, bound to
 * `dpop` when the app holds a DPoP key. `prompt: "consent"` asks again when a consent already
 * covers what the app asks for.
 */
export const connectApp = async (
  person: { headers: Headers },
  {
    dpop,
    organizationId,
    prompt,
    scope,
  }: { dpop?: DpopKey; organizationId: string; prompt?: "consent"; scope: string },
  clientId?: string,
) => {
  const authorization = await authorize(person, {
    clientId: clientId ?? (await newClientId()),
    prompt,
  });
  let { url } = authorization;
  if (url.startsWith("/oauth/workspace")) {
    url = await pickWorkspace(person, url, await slugOf(organizationId));
  }
  if (!url.startsWith("/oauth/consent")) {
    throw new Error(`Expected the consent page, got ${url}`);
  }
  const callback = await nextUrl(await giveConsent(person, url, { scope }));
  return {
    clientId: authorization.clientId,
    ...(await exchangeCode(authorization, callback, dpop)),
  };
};
