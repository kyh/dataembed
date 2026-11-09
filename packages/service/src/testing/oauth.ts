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

const EVERY_SCOPE = "read write admin offline_access";

/** In-process requests carry no client IP, so they share one bucket per path across suites. */
export const resetOAuthRateLimits = () =>
  db.delete(rateLimit).where(like(rateLimit.key, "no-trusted-ip|/oauth2/%"));

type HeadersLike = ConstructorParameters<typeof Headers>[0];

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

export const nextUrl = async (response: Response) => {
  const body: unknown = await response.json();
  const parsed = redirectSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error(`Expected a redirect, got ${response.status} ${JSON.stringify(body)}`);
  }
  return parsed.data.url;
};

const queryOf = (url: string) => url.slice(url.indexOf("?") + 1);

export interface Authorization {
  clientId: string;
  verifier: string;
}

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

interface DpopKey {
  proof: (method: string, url: string, accessToken?: string) => string;
}

const base64url = (value: JsonObject) => Buffer.from(JSON.stringify(value)).toString("base64url");

const ecPublicJwkSchema = z.object({
  crv: z.string(),
  kty: z.string(),
  x: z.string(),
  y: z.string(),
});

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

const TOKEN_URL = `${APP_URL}/api/auth/oauth2/token`;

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

/** `prompt: "consent"` asks again when a consent already covers what the app asks for. */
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
