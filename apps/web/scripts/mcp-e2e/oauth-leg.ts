/**
 * The OAuth leg: an MCP client signs in the way Claude or Cursor does. It registers itself, sends
 * the owner's browser to authorize, the owner picks the workspace on `/oauth/workspace` and ticks
 * scopes on `/oauth/consent` (the admin permissions start unticked), and the client exchanges the
 * code (PKCE) for a token that lists only what was allowed. A second sign-in adds two admin
 * permissions; the grant then mints a key. A member can't grant an admin permission, the
 * provider's own consent endpoints are gone, and revoking the grant from Settings' tools (a key's
 * `connected_apps_revoke`) ends both the token and the key it minted.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Scope } from "@repo/contract/access";
import { isAdminScope, SCOPES } from "@repo/contract/access";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-contract";
import { agentToolsFor } from "@repo/service/agent-tools/registry";
import type { Browser } from "playwright";
import { z } from "zod";

import type { Agent } from "./agents";
import { callOk, connectAgent, mcpStatus } from "./agents";
import { browserFor } from "./browser";
import type { Person } from "./people";
import { browserFetch, rpcOk } from "./people";

/** Where the app's callback would be: the browser's visit there is caught, never served. */
const REDIRECT_URI = "http://127.0.0.1:53682/callback";
const APP_NAME = "Dataembed e2e app";
const STANDARD_SCOPES = SCOPES.filter((scope) => !isAdminScope(scope.id)).map(({ id }) => id);

/** What an MCP client keeps of its sign-in (Claude Code keeps it in the keychain). */
interface OAuthClientState {
  /** Where the client last sent the person's browser. */
  authorizationUrl: URL | null;
  client: OAuthClientInformationMixed | undefined;
  tokens: OAuthTokens | undefined;
  verifier: string;
}

/** An MCP client's OAuth state, in memory. */
const memoryOAuthClient = () => {
  const state: OAuthClientState = {
    authorizationUrl: null,
    client: undefined,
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
    /** Forgets the tokens, so the next connection signs in again. */
    forgetTokens: () => {
      state.tokens = undefined;
    },
    provider,
  };
};

type MemoryOAuthClient = ReturnType<typeof memoryOAuthClient>;

const escapeRegExp = (text: string) => text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);

const waitFor = async <T>(read: () => T | null, what: string, timeoutMs = 30_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = read();
    if (value !== null) {
      return value;
    }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}`);
};

/**
 * The person's browser through the sign-in: the picker (pick `workspaceName`), then the consent
 * page, which must show the standard scopes ticked and the admin permissions unticked; `tick`
 * adds admin permissions before Allow. Returns the code the app's callback receives.
 */
const authorizeInBrowser = async (
  browser: Browser,
  person: Person,
  url: URL,
  { tick, workspaceName }: { tick: readonly Scope[]; workspaceName: string },
) => {
  const context = await browserFor(browser, person);
  try {
    const page = await context.newPage();
    let code: string | null = null;
    await page.route(`${REDIRECT_URI}**`, async (route) => {
      code = new URL(route.request().url()).searchParams.get("code");
      await route.fulfill({ body: "Connected", contentType: "text/plain" });
    });
    await page.goto(url.toString());
    await page.waitForURL(/\/oauth\/workspace/u);
    await page
      .getByRole("radio", {
        name: new RegExp(`^${escapeRegExp(workspaceName)} (Owner|Admin|Member)$`, "u"),
      })
      .check();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/oauth\/consent/u);
    await page.getByRole("button", { name: "Allow" }).waitFor();
    for (const scope of SCOPES) {
      const box = page.getByRole("checkbox", { name: scope.id });
      assert.equal(
        await box.isChecked(),
        !isAdminScope(scope.id),
        `${scope.id} starts ${isAdminScope(scope.id) ? "unticked" : "ticked"} on the consent page`,
      );
    }
    for (const scope of tick) {
      await page.getByRole("checkbox", { name: scope }).click();
    }
    await page.getByRole("button", { name: "Allow" }).click();
    return await waitFor(() => code, "the app's callback");
  } finally {
    await context.close();
  }
};

/** Connects the app, signing the owner in through the browser when it has no valid token. */
const signIn = async (
  origin: string,
  app: MemoryOAuthClient,
  sign: (url: URL) => Promise<string>,
): Promise<Agent> => {
  const { provider } = app;
  try {
    return await connectAgent(origin, "OAuth app", { provider });
  } catch (error) {
    if (!(error instanceof UnauthorizedError)) {
      throw error;
    }
  }
  const authorizationUrl = app.authorizationUrl();
  assert.ok(authorizationUrl, "the client was sent to authorize");
  const code = await sign(authorizationUrl);
  const result = await auth(provider, {
    authorizationCode: code,
    serverUrl: new URL(`${origin}/api/mcp`),
  });
  assert.equal(result, "AUTHORIZED");
  return connectAgent(origin, "OAuth app", { provider });
};

const toolSet = (scopes: readonly Scope[]) =>
  agentToolsFor({ role: "owner", scopes })
    .map((tool) => tool.name)
    .toSorted();

const workspaceIdOf = z.object({ workspace: z.object({ id: z.string() }) });
const keyTokenOf = z.object({ token: z.string().startsWith("de_") });
const appsOf = z.object({
  apps: z.array(z.object({ appName: z.string(), id: z.string(), scopes: z.array(z.string()) })),
});
const redirectOf = z.object({ url: z.string() });
const pickedOf = z.object({ picked: z.literal(true) });

/**
 * A member's consent that names an admin permission, posted as a hand-made browser request (the
 * page never offers it): the guard on `/oauth2/consent` refuses it.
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
    scope: "records:read settings:manage",
    state: "e2e",
  });
  const json = { accept: "application/json", "content-type": "application/json" };
  const authorize = await browserFetch(member, `/api/auth/oauth2/authorize?${params}`, {
    headers: json,
  });
  let { url } = redirectOf.parse(await authorize.json());
  if (url.startsWith("/oauth/workspace")) {
    await rpcOk(member, "connectedApps/pickWorkspace", { workspace }, pickedOf);
    const next = await browserFetch(member, "/api/auth/oauth2/continue", {
      body: JSON.stringify({ oauth_query: url.slice(url.indexOf("?") + 1), postLogin: true }),
      headers: json,
      method: "POST",
    });
    ({ url } = redirectOf.parse(await next.json()));
  }
  assert.match(url, /^\/oauth\/consent/u, "the member reaches the consent page");
  const consent = await browserFetch(member, "/api/auth/oauth2/consent", {
    body: JSON.stringify({
      accept: true,
      oauth_query: url.slice(url.indexOf("?") + 1),
      scope: "records:read settings:manage",
    }),
    headers: { ...json, [WORKSPACE_HEADER]: workspace },
    method: "POST",
  });
  const answer = await consent.text();
  assert.ok(
    consent.status >= 400 && consent.status < 500,
    `a member's consent with settings:manage is refused: ${consent.status} ${answer}`,
  );
};

export interface OAuthLeg {
  browser: Browser;
  member: Person;
  origin: string;
  owner: Person;
  ownerKey: Agent;
  /** The owner's other workspace, the browser's active one while the app signs in. */
  second: { id: string; name: string };
  workspace: { id: string; name: string };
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
  // The browser works in the other workspace: the grant still goes where the owner picks.
  await rpcOk(owner, "workspace/switch", { id: second.id }, workspaceIdOf);

  const client = memoryOAuthClient();
  const sign = (tick: readonly Scope[]) => (url: URL) =>
    authorizeInBrowser(browser, owner, url, { tick, workspaceName: workspace.name });

  console.log("  sign in, allowing the standard scopes");
  let app = await signIn(origin, client, sign([]));
  assert.ok(client.accessToken().startsWith("deo_"), "OAuth access tokens start with deo_");
  assert.deepEqual(await app.toolNames(), toolSet(STANDARD_SCOPES), "the standard tools");
  const summary = workspaceIdOf.parse(await callOk(app, "workspace_get"));
  assert.equal(summary.workspace.id, workspace.id, "the grant is for the picked workspace");
  await callOk(app, "records_list", { limit: 5, object: "companies" });
  await app.close();

  console.log("  sign in again, adding team:manage and credentials:manage");
  client.forgetTokens();
  const widened: Scope[] = ["team:manage", "credentials:manage"];
  app = await signIn(origin, client, sign(widened));
  assert.deepEqual(
    await app.toolNames(),
    toolSet([...STANDARD_SCOPES, ...widened]),
    "the standard tools, the team's and the credentials'",
  );
  const minted = keyTokenOf.parse(
    await callOk(app, "api_keys_create", {
      name: "Minted by the e2e app",
      scopes: ["records:read"],
    }),
  );
  const child = await connectAgent(origin, "key minted by the app", { bearer: minted.token });
  await callOk(child, "records_list", { limit: 1, object: "companies" });
  await child.close();
  const appToken = client.accessToken();
  await app.close();

  console.log("  a member can't allow an admin permission; the provider's consent API is gone");
  await memberConsentIsRefused(member, client.clientId(), workspace.id);
  const updateConsent = await browserFetch(owner, "/api/auth/oauth2/update-consent", {
    body: JSON.stringify({ id: "any", update: { scopes: ["workspace:delete"] } }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  assert.equal(updateConsent.status, 404, "/oauth2/update-consent is disabled");

  console.log("  the owner's key lists and disconnects the app");
  const { apps } = appsOf.parse(await callOk(ownerKey, "connected_apps_list"));
  const grant = apps.find((candidate) => candidate.appName === APP_NAME);
  assert.ok(grant, "connected_apps_list shows the app");
  assert.deepEqual(grant.scopes.toSorted(), [...STANDARD_SCOPES, ...widened].toSorted());
  await callOk(ownerKey, "connected_apps_revoke", { app: APP_NAME });
  assert.equal(await mcpStatus(origin, appToken), 401, "the app's token stops at once");
  assert.equal(await mcpStatus(origin, minted.token), 401, "and so does the key it minted");

  await rpcOk(owner, "workspace/switch", { id: workspace.id }, workspaceIdOf);
};
