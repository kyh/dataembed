/**
 * The OAuth leg: an MCP client signs in the way Claude or Cursor does. It registers itself, sends
 * the owner's browser to authorize, the owner picks the workspace on `/oauth/workspace` (which
 * starts the authorization again naming it) and a scope on `/oauth/consent` (write to start, admin
 * opt-in), and the client exchanges the code (PKCE) for a token that lists only what was allowed:
 * a Bearer token, used as a 2025-era client. A second sign-in, as a 2026-07-28 client, picks read:
 * its writes are refused. A third, holding a DPoP key (RFC 9449), picks admin and gets a token
 * bound to that key, taken only with a fresh proof of it; the grant then mints a key. A member can't grant admin, the provider's own consent
 * endpoints are gone, and revoking the grant from Settings' tools (a key's
 * `connected_apps_revoke`) ends both the token and the key it minted.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

import type {
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { auth, DpopSession, UnauthorizedError } from "@modelcontextprotocol/client";
import type { Scope } from "@repo/contract/access";
import { SCOPES, scopeInfo } from "@repo/contract/access";
import { agentToolsFor } from "@repo/service/agent-tools/registry";
import { WORKSPACE_PARAM } from "@repo/service/oauth/workspace-pick";
import type { Browser } from "playwright";
import { z } from "zod";

import type { Agent, Era } from "./agents";
import { callFails, callOk, connectAgent, mcpStatus } from "./agents";
import { callApproved } from "./approvals";
import { browserFor } from "./browser";
import { e2eFetch } from "./client-address";
import type { Person } from "./people";
import { browserFetch, rpcOk } from "./people";
import { keyTokenOf, workspaceOf } from "./shapes";

/** Where the app's callback would be: the browser's visit there is caught, never served. */
const REDIRECT_URI = "http://127.0.0.1:53682/callback";
const APP_NAME = "Dataembed e2e app";

/** What an MCP client keeps of its sign-in (Claude Code keeps it in the keychain). */
interface OAuthClientState {
  /** Where the client last sent the person's browser. */
  authorizationUrl: URL | null;
  client: StoredOAuthClientInformation | undefined;
  /** Where it found the authorization server, kept across the browser's round trip. */
  discovery: OAuthDiscoveryState | undefined;
  /** The key it proves when it asks for tokens and uses them, once it holds one (RFC 9449). */
  dpop: DpopSession | undefined;
  tokens: StoredOAuthTokens | undefined;
  verifier: string;
}

/** An MCP client's OAuth state, in memory. */
const memoryOAuthClient = () => {
  const state: OAuthClientState = {
    authorizationUrl: null,
    client: undefined,
    discovery: undefined,
    dpop: undefined,
    tokens: undefined,
    verifier: "",
  };
  const provider: OAuthClientProvider = {
    clientInformation: () => state.client,
    clientMetadata: {
      client_name: APP_NAME,
      grant_types: ["authorization_code", "refresh_token"],
      redirect_uris: [REDIRECT_URI],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    codeVerifier: () => state.verifier,
    discoveryState: () => state.discovery,
    dpop: () => state.dpop,
    redirectToAuthorization: (url) => {
      state.authorizationUrl = url;
    },
    redirectUrl: REDIRECT_URI,
    saveClientInformation: (client) => {
      state.client = client;
    },
    saveCodeVerifier: (verifier) => {
      state.verifier = verifier;
    },
    saveDiscoveryState: (discovery) => {
      state.discovery = discovery;
    },
    saveTokens: (tokens) => {
      state.tokens = tokens;
    },
    tokens: () => state.tokens,
  };
  return {
    accessToken: () => {
      assert.ok(state.tokens, "the app has no token");
      return state.tokens.access_token;
    },
    authorizationUrl: () => state.authorizationUrl,
    clientId: () => {
      assert.ok(state.client, "the app isn't registered");
      return state.client.client_id;
    },
    /** The app's DPoP key. */
    dpopKey: () => {
      assert.ok(state.dpop, "the app holds no DPoP key");
      return state.dpop;
    },
    /** Forgets the tokens, so the next connection signs in again. */
    forgetTokens: () => {
      state.tokens = undefined;
    },
    /** From now on the app asks for tokens bound to a key of its own, and proves it on each use. */
    holdDpopKey: async () => {
      state.dpop = await DpopSession.create();
    },
    provider,
    tokenType: () => state.tokens?.token_type,
  };
};

type MemoryOAuthClient = ReturnType<typeof memoryOAuthClient>;

/**
 * The owner's browser through the sign-in: the picker (pick `workspaceName`), then the consent
 * page, which must start at write; `pick` is the scope chosen before Allow. Returns what the app's callback receives: the code, and the
 * issuer when the authorization server names it (RFC 9207).
 */
const authorizeInBrowser = async (
  browser: Browser,
  owner: Person,
  url: URL,
  { pick, workspaceName }: { pick: Scope; workspaceName: string },
) => {
  const context = await browserFor(browser, owner);
  try {
    const page = await context.newPage();
    await page.route(`${REDIRECT_URI}**`, (route) =>
      route.fulfill({ body: "Connected", contentType: "text/plain" }),
    );
    await page.goto(url.toString());
    await page.waitForURL(/\/oauth\/workspace/u);
    await page.getByRole("radio", { exact: true, name: `${workspaceName} Owner` }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/oauth\/consent/u);
    await page.getByRole("button", { name: "Allow" }).waitFor();
    const radioOf = (scope: Scope) =>
      page.getByRole("radio", { exact: true, name: `${scopeInfo(scope).label} ${scope}` });
    for (const scope of SCOPES) {
      assert.equal(
        await radioOf(scope).isChecked(),
        scope === "write",
        `${scope} ${scope === "write" ? "is" : "isn't"} picked to start on the consent page`,
      );
    }
    if (pick !== "write") {
      await radioOf(pick).click();
    }
    const [callback] = await Promise.all([
      page.waitForRequest(`${REDIRECT_URI}**`),
      page.getByRole("button", { name: "Allow" }).click(),
    ]);
    const { searchParams } = new URL(callback.url());
    const code = searchParams.get("code");
    assert.ok(code, "the callback carries a code");
    return { code, iss: searchParams.get("iss") ?? undefined };
  } finally {
    await context.close();
  }
};

/** Connects the app in `era`; with no valid token, the owner signs it in through the browser. */
const signIn = async (
  origin: string,
  app: MemoryOAuthClient,
  sign: (url: URL) => Promise<{ code: string; iss: string | undefined }>,
  era: Era,
): Promise<Agent> => {
  const { provider } = app;
  try {
    return await connectAgent(origin, "OAuth app", { provider }, era);
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) {
      throw error;
    }
  }
  const authorizationUrl = app.authorizationUrl();
  assert.ok(authorizationUrl, "the client was sent to authorize");
  const { code, iss } = await sign(authorizationUrl);
  const result = await auth(provider, {
    authorizationCode: code,
    fetchFn: e2eFetch,
    iss,
    serverUrl: new URL(`${origin}/api/mcp`),
  });
  assert.equal(result, "AUTHORIZED");
  return connectAgent(origin, "OAuth app", { provider }, era);
};

const toolSet = (scope: Scope) =>
  agentToolsFor({ actor: { id: "app", name: "OAuth app", type: "oauth" }, role: "owner", scope })
    .map((tool) => tool.name)
    .toSorted();

const appsOf = z.object({
  apps: z.array(z.object({ appName: z.string(), id: z.string(), scope: z.string().nullable() })),
});
const redirectOf = z.object({ url: z.string() });

/**
 * A member's consent that allows admin, posted as a hand-made browser request (the page never
 * offers it), for the workspace the authorization names (`workspace`, its slug): the
 * guard on `/oauth2/consent` refuses it.
 */
const memberConsentIsRefused = async (member: Person, clientId: string, workspace: string) => {
  const verifier = randomBytes(32).toString("base64url");
  const params = new URLSearchParams({
    client_id: clientId,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    redirect_uri: REDIRECT_URI,
    resource: `${member.origin}/api/mcp`,
    response_type: "code",
    scope: "read write admin",
    state: "e2e",
  });
  params.set(WORKSPACE_PARAM, workspace);
  const json = { accept: "application/json", "content-type": "application/json" };
  const authorize = await browserFetch(member, `/api/auth/oauth2/authorize?${params}`, {
    headers: json,
  });
  const { url } = redirectOf.parse(await authorize.json());
  // The request names the workspace: no picker, though the member has two.
  assert.match(url, /^\/oauth\/consent/u, "the member reaches the consent page");
  const consent = await browserFetch(member, "/api/auth/oauth2/consent", {
    body: JSON.stringify({
      accept: true,
      oauth_query: url.slice(url.indexOf("?") + 1),
      scope: "read write admin",
    }),
    headers: json,
    method: "POST",
  });
  const answer = await consent.text();
  assert.ok(
    consent.status >= 400 && consent.status < 500,
    `a member's consent with admin is refused: ${consent.status} ${answer}`,
  );
};

export interface OAuthLeg {
  browser: Browser;
  member: Person;
  origin: string;
  owner: Person;
  ownerKey: Agent;
  /** The owner's other workspace, the one they used last while the app signs in. */
  second: { id: string; name: string; slug: string };
  workspace: { id: string; name: string; slug: string };
}

export const runOAuthLeg = async ({
  browser,
  member,
  origin,
  owner,
  ownerKey,
  second,
  workspace,
}: OAuthLeg) => {
  // The owner used the other workspace last (the picker preselects it): the grant still goes
  // where they pick.
  await rpcOk(owner, "workspace/get", {}, workspaceOf, second.slug);
  const approver = { person: owner, workspace: workspace.slug };

  const client = memoryOAuthClient();
  const sign = (pick: Scope) => (url: URL) =>
    authorizeInBrowser(browser, owner, url, { pick, workspaceName: workspace.name });

  console.log("  sign in as a 2025-era client, allowing write: a Bearer token");
  let app = await signIn(origin, client, sign("write"), "legacy");
  assert.ok(client.accessToken().startsWith("deo_"), "OAuth access tokens start with deo_");
  assert.match(client.tokenType() ?? "", /^bearer$/iu, "a token bound to no key");
  assert.deepEqual(await app.toolNames(), toolSet("write"), "the write tools");
  const summary = workspaceOf.parse(await callOk(app, "workspace_get"));
  assert.equal(summary.workspace.id, workspace.id, "the grant is for the picked workspace");
  await callOk(app, "records_list", { limit: 5, object: "companies" });
  await app.close();

  console.log("  sign in again as a 2026-07-28 client, allowing read: a write is refused");
  client.forgetTokens();
  app = await signIn(origin, client, sign("read"), "modern");
  assert.deepEqual(await app.toolNames(), toolSet("read"), "the read tools");
  await callOk(app, "records_list", { limit: 1, object: "companies" });
  await callFails(
    app,
    "records_create",
    { object: "companies", records: [{ values: { name: "Nope" } }] },
    /\(write\)/u,
  );
  await app.close();

  console.log("  sign in again holding a DPoP key, allowing admin");
  client.forgetTokens();
  await client.holdDpopKey();
  app = await signIn(origin, client, sign("admin"), "modern");
  const appToken = client.accessToken();
  const dpop = client.dpopKey();
  assert.equal(client.tokenType(), "DPoP", "the token is bound to the app's key");
  assert.equal(await mcpStatus(origin, appToken), 401, "a DPoP-bound token sent as Bearer stops");
  assert.equal(
    await mcpStatus(origin, appToken, dpop),
    200,
    "with a fresh proof of its key, it works",
  );
  assert.deepEqual(await app.toolNames(), toolSet("admin"), "every tool an owner's admin reaches");
  const minted = keyTokenOf.parse(
    await callApproved(approver, app, "api_keys_create", {
      name: "Minted by the e2e app",
      scope: "read",
    }),
  );
  const child = await connectAgent(origin, "key minted by the app", { bearer: minted.token });
  await callOk(child, "records_list", { limit: 1, object: "companies" });
  await child.close();
  await app.close();

  console.log("  a member can't allow admin; the provider's consent API is gone");
  await memberConsentIsRefused(member, client.clientId(), workspace.slug);
  const updateConsent = await browserFetch(owner, "/api/auth/oauth2/update-consent", {
    body: JSON.stringify({ id: "any", update: { scopes: ["admin"] } }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(updateConsent.status, 404, "/oauth2/update-consent is disabled");

  console.log("  the owner's key lists and disconnects the app");
  const { apps } = appsOf.parse(await callOk(ownerKey, "connected_apps_list"));
  const grant = apps.find((candidate) => candidate.appName === APP_NAME);
  assert.ok(grant, "connected_apps_list shows the app");
  assert.equal(grant.scope, "admin");
  await callApproved(approver, ownerKey, "connected_apps_revoke", { app: APP_NAME });
  assert.equal(await mcpStatus(origin, appToken, dpop), 401, "the app's token stops at once");
  assert.equal(await mcpStatus(origin, minted.token), 401, "and so does the key it minted");
};
