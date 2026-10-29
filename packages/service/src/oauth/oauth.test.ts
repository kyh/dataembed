// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, beforeEach, describe, test } from "node:test";

import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  member,
  oauthAccessToken,
  oauthConsent,
  organization,
  rateLimit,
  user,
  verification,
} from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { agentToolsFor } from "../agent-tools/registry";
import { createApiKey } from "../api-keys/api-keys";
import { getAuth } from "../auth/auth";
import { DISABLED_OAUTH_PATHS } from "../auth/oauth";
import { handleMcpRequest } from "../mcp/server";
import { mcpInstructions } from "../mcp/instructions";
import { createORPCContext } from "../orpc-context";
import { credentialLimitKey, RATE_LIMITS } from "../rate-limit";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asKey, asPerson, signUp } from "../testing/people";
import {
  authFetch,
  authorize,
  connectApp,
  continueAuthorization,
  dpopKey,
  exchangeCode,
  giveConsent,
  newClientId,
  nextUrl,
  parseClient,
  pickWorkspace,
  registerClient,
  resetOAuthRateLimits,
} from "../testing/oauth";
import { routerClientFor } from "../testing/router-client";
import { closeTestPools, setMemberRole } from "../testing/workspace-fixture";
import { oauthWorkspace } from "../workspace/resolve-workspace";
import { createWorkspaceContext } from "../workspace/workspace-context";
import {
  authorizationServerMetadataResponse,
  protectedResourceMetadataResponse,
} from "./discovery";
import type { OAuthPrincipal } from "./oauth-auth";
import {
  appIdentity,
  authenticateOAuthToken,
  grantActorName,
  MCP_RESOURCE,
  MCP_RESOURCE_METADATA_URL,
  OAUTH_ISSUER,
  oauthGrantStillValid,
} from "./oauth-auth";

/**
 * OAuth for MCP clients, end to end through better-auth's handler and the MCP route handler with
 * real sessions: discovery, the 401 challenge, registration of native and web clients, the
 * per-authorization workspace pick, the consent guard (scopes only downward, for the workspace
 * the page showed), tokens acting with the grant's current scopes and the person's current role,
 * connected apps (list, revoke, cross-tenant), keys issued through a grant, and what ends a
 * grant: revoking it, the person leaving or being removed, a ban, a password reset, deleting the
 * workspace.
 */
const STANDARD = "records:read records:write schema:read schema:write plugins:run offline_access";

const joinAs = async (person: SignedUpPerson, organizationId: string, role: MemberRole) => {
  await db
    .insert(member)
    .values({ createdAt: new Date(), id: randomUUID(), organizationId, role, userId: person.id });
};

/** A connected app, as the tool lists the registry builds for one see it. */
const APP = { id: "app", name: "Test MCP client via someone", type: "oauth" } as const;

/** The grant a token acts through, once authenticated (failing loudly when it isn't). */
const grantOf = async (token: string): Promise<OAuthPrincipal> => {
  const result = await authenticateOAuthToken(token);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.grant;
};

/** Whether a token authenticates now. */
const works = async (token: string) => {
  const result = await authenticateOAuthToken(token);
  return result.ok;
};

/** A client acting as the app holding `token`, with its grant as it stands now. */
const asApp = async (token: string) =>
  routerClientFor({ grant: await grantOf(token), kind: "oauth" });

/** A JSON-RPC request to the MCP server with `token`. */
const mcpCall = (token: string, method: string) =>
  handleMcpRequest(
    new Request(MCP_RESOURCE, {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method }),
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      method: "POST",
    }),
  );

/** A ping to the MCP server with `authorization`, and a DPoP proof when given. */
const pingAs = (authorization: string, proof?: string) => {
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    authorization,
    "content-type": "application/json",
  });
  if (proof !== undefined) {
    headers.set("dpop", proof);
  }
  return handleMcpRequest(
    new Request(MCP_RESOURCE, {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
      headers,
      method: "POST",
    }),
  );
};

const toolsListSchema = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

const toolNames = async (token: string) => {
  const response = await mcpCall(token, "tools/list");
  assert.equal(response.status, 200);
  return toolsListSchema.parse(await response.json()).result.tools.map((tool) => tool.name);
};

const isRevoked = async (keyId: string) => {
  const row = await db.query.apiKey.findFirst({ where: { id: keyId } });
  return Boolean(row?.revokedAt);
};

const grantsOf = (userId: string) => db.query.oauthConsent.findMany({ where: { userId } });

/** The reason in an OAuth error response. */
const descriptionOf = async (response: Response) => {
  const body = z.object({ error_description: z.string() }).parse(await response.json());
  return body.error_description;
};

describe("an app's identity", () => {
  test("a client id metadata document vouches for its domain; a registration only claims a name", () => {
    assert.deepEqual(
      appIdentity({
        clientDiscoveryId: "cimd",
        clientId: "https://claude.ai/oauth/mcp-client-metadata.json",
        name: "Claude",
      }),
      { name: "Claude", verifiedDomain: "claude.ai" },
    );
    const registered = appIdentity({ clientDiscoveryId: null, clientId: "abc", name: "Claude" });
    assert.deepEqual(registered, { name: "Claude", verifiedDomain: null });
    assert.equal(grantActorName(registered, "Ada"), "Claude (unverified) via Ada");
    assert.equal(
      grantActorName({ name: "Claude", verifiedDomain: "claude.ai" }, "Ada"),
      "Claude via Ada",
    );
    // A name is one line, bounded, and never blank.
    assert.equal(
      appIdentity({ clientDiscoveryId: null, clientId: "abc", name: "Evil\nApp\u202E" }).name,
      "Evil App",
    );
    assert.equal(
      appIdentity({ clientDiscoveryId: null, clientId: "abc", name: " \u200B " }).name,
      "Unnamed app",
    );
    assert.equal(
      appIdentity({
        clientDiscoveryId: "cimd",
        clientId: "https://cursor.com/mcp.json",
        name: null,
      }).name,
      "cursor.com",
    );
    assert.ok(
      appIdentity({ clientDiscoveryId: null, clientId: "abc", name: "x".repeat(200) }).name
        .length <= 60,
    );
  });
});

describe("OAuth for MCP clients", { skip: dbSuiteSkip }, () => {
  const people: SignedUpPerson[] = [];
  const person = async (name: string) => {
    const signed = await signUp(name);
    people.push(signed);
    return signed;
  };

  beforeEach(async () => {
    await resetOAuthRateLimits();
  });

  after(async () => {
    for (const each of people) {
      await db.delete(organization).where(eq(organization.id, each.organizationId));
      await db.delete(user).where(eq(user.id, each.id));
    }
    await closeTestPools();
  });

  test("discovery documents name the MCP resource, the issuer and every scope", async () => {
    const resource = await protectedResourceMetadataResponse();
    assert.equal(resource.headers.get("access-control-allow-origin"), "*");
    const prm = z
      .object({
        authorization_servers: z.array(z.string()),
        bearer_methods_supported: z.array(z.string()),
        resource: z.string(),
        scopes_supported: z.array(z.string()),
      })
      .parse(await resource.json());
    assert.equal(prm.resource, MCP_RESOURCE);
    assert.deepEqual(prm.authorization_servers, [OAUTH_ISSUER]);
    assert.deepEqual(prm.bearer_methods_supported, ["header"]);
    assert.ok(prm.scopes_supported.includes("workspace:delete"));
    const server = await authorizationServerMetadataResponse(
      new Request(`${OAUTH_ISSUER}/.well-known/oauth-authorization-server`),
    );
    assert.equal(server.headers.get("access-control-allow-origin"), "*");
    const as = z
      .object({
        client_id_metadata_document_supported: z.boolean(),
        grant_types_supported: z.array(z.string()),
        issuer: z.string(),
        registration_endpoint: z.string(),
      })
      .parse(await server.json());
    assert.equal(as.issuer, OAUTH_ISSUER);
    assert.equal(as.client_id_metadata_document_supported, true);
    assert.deepEqual(as.grant_types_supported, ["authorization_code", "refresh_token"]);
  });

  test("/api/mcp challenges a missing or bad token with the resource metadata and every scope", async () => {
    const missing = await handleMcpRequest(
      new Request(MCP_RESOURCE, { body: "{}", method: "POST" }),
    );
    assert.equal(missing.status, 401);
    const challenge = missing.headers.get("www-authenticate") ?? "";
    assert.match(challenge, new RegExp(`resource_metadata="${MCP_RESOURCE_METADATA_URL}"`, "u"));
    assert.match(challenge, /scope="records:read .*workspace:delete offline_access"/u);
    assert.doesNotMatch(challenge, /invalid_token/u);
    const bad = await mcpCall("deo_not-a-token", "ping");
    assert.equal(bad.status, 401);
    assert.match(bad.headers.get("www-authenticate") ?? "", /error="invalid_token"/u);
  });

  test("an app holding a DPoP key gets tokens bound to it, which /api/mcp takes only with a fresh proof of that key", async () => {
    const dee = await person("Dee");
    const key = dpopKey();
    const bound = await connectApp(dee, {
      dpop: key,
      organizationId: dee.organizationId,
      scope: STANDARD,
    });
    assert.equal(bound.token_type, "DPoP");
    const token = bound.access_token;
    const proof = key.proof("POST", MCP_RESOURCE, token);
    const served = await pingAs(`DPoP ${token}`, proof);
    assert.equal(served.status, 200);
    const refusals: [string, string | undefined, string][] = [
      // The same proof again: a replay.
      [`DPoP ${token}`, proof, "invalid_dpop_proof"],
      [`DPoP ${token}`, dpopKey().proof("POST", MCP_RESOURCE, token), "invalid_dpop_proof"],
      [`DPoP ${token}`, key.proof("POST", `${MCP_RESOURCE}/other`, token), "invalid_dpop_proof"],
      [`DPoP ${token}`, key.proof("GET", MCP_RESOURCE, token), "invalid_dpop_proof"],
      // A proof that doesn't present this token (no `ath`).
      [`DPoP ${token}`, key.proof("POST", MCP_RESOURCE), "invalid_dpop_proof"],
      [`DPoP ${token}`, undefined, "invalid_dpop_proof"],
      // A bound token presented as a bearer token: stolen, as far as the server can tell.
      [`Bearer ${token}`, undefined, "invalid_token"],
    ];
    for (const [authorization, proofJwt, error] of refusals) {
      const response = await pingAs(authorization, proofJwt);
      assert.equal(response.status, 401, `${authorization.split(" ")[0]} ${error}`);
      assert.match(
        response.headers.get("www-authenticate") ?? "",
        new RegExp(`^DPoP algs="[^"]*ES256[^"]*", error="${error}"`, "u"),
      );
    }

    // A token bound to no key, and an API key, are bearer tokens: the DPoP scheme is refused.
    const plain = await connectApp(dee, { organizationId: dee.organizationId, scope: STANDARD });
    assert.equal(plain.token_type, "Bearer");
    const plainAsBearer = await pingAs(`Bearer ${plain.access_token}`);
    assert.equal(plainAsBearer.status, 200);
    const plainAsDpop = await pingAs(
      `DPoP ${plain.access_token}`,
      key.proof("POST", MCP_RESOURCE, plain.access_token),
    );
    assert.equal(plainAsDpop.status, 401);
    assert.match(
      plainAsDpop.headers.get("www-authenticate") ?? "",
      /^DPoP .*error="invalid_token"/u,
    );
    const { token: apiKey } = await createApiKey(
      createWorkspaceContext({
        actor: { id: dee.id, name: "Dee", type: "user" },
        organizationId: dee.organizationId,
        role: "owner",
        userId: dee.id,
      }),
      { name: "Dee's script", scopes: ["records:read"] },
    );
    const keyAsDpop = await pingAs(`DPoP ${apiKey}`, key.proof("POST", MCP_RESOURCE, apiKey));
    assert.equal(keyAsDpop.status, 401);
    assert.match(keyAsDpop.headers.get("www-authenticate") ?? "", /^DPoP .*error="invalid_token"/u);
    const keyAsBearer = await pingAs(`Bearer ${apiKey}`);
    assert.equal(keyAsBearer.status, 200);
  });

  test("registration infers native apps from loopback and custom-scheme callbacks, and keeps web ones https", async () => {
    const loopback = await parseClient(await registerClient(["http://127.0.0.1:33418/callback"]));
    assert.equal(loopback.application_type, "native");
    const custom = await parseClient(
      await registerClient(["cursor://anysphere.cursor-retrieval/oauth/dataembed/callback"]),
    );
    assert.equal(custom.application_type, "native");
    const web = await parseClient(
      await registerClient(["https://claude.ai/api/mcp/auth_callback"]),
    );
    assert.equal(web.application_type, "web");
    const plainHttp = await registerClient(["http://app.example.com/callback"]);
    assert.ok(plainHttp.status >= 400, "a web client's callback must be https");
  });

  test("one workspace: no picker; the grant acts as the person there with the scopes they ticked", async () => {
    const ada = await person("Ada");
    const clientId = await newClientId();
    const authorization = await authorize(ada, { clientId });
    assert.match(authorization.url, /^\/oauth\/consent\?/u);
    const callback = await nextUrl(
      await giveConsent(ada, authorization.url, { scope: STANDARD, workspace: ada.organizationId }),
    );
    const tokens = await exchangeCode(authorization, callback);
    assert.ok(tokens.access_token.startsWith("deo_"));
    assert.ok(tokens.refresh_token);
    const grant = await grantOf(tokens.access_token);
    assert.equal(grant.organizationId, ada.organizationId);
    assert.equal(grant.userId, ada.id);
    assert.equal(grant.role, "owner");
    assert.deepEqual(grant.scopes, [
      "records:read",
      "records:write",
      "schema:read",
      "schema:write",
      "plugins:run",
    ]);
    assert.match(grant.name, /^Test MCP client \(unverified\) via Ada$/u);
    // The standard tools, for an owner: none of the admin ones.
    const names = await toolNames(tokens.access_token);
    assert.equal(
      names.length,
      agentToolsFor({ actor: APP, role: "owner", scopes: grant.scopes }).length,
    );
    assert.equal(names.length, 35);
    assert.equal(names.includes("workspace_rename"), false);
    // Changes are recorded as the app acting for the person.
    const app = await asApp(tokens.access_token);
    const { workspace } = await app.workspace.get({});
    assert.equal(workspace.id, ada.organizationId);
  });

  test("several workspaces: the picker, no loop after a pick, and a continue without one goes back", async () => {
    const grace = await person("Grace");
    const second = await asPerson(grace).workspace.create({ name: "Grace's second" });
    await asPerson(grace).workspace.switch({ id: grace.organizationId });
    const authorization = await authorize(grace, { clientId: await newClientId() });
    assert.match(authorization.url, /^\/oauth\/workspace\?/u);
    // A continue alone proves nothing: back to the picker.
    const unpicked = await nextUrl(await continueAuthorization(grace, authorization.url));
    assert.match(unpicked, /^\/oauth\/workspace\?/u);
    await pickWorkspace(grace, second.workspace.id);
    const consentUrl = await nextUrl(await continueAuthorization(grace, authorization.url));
    assert.match(consentUrl, /^\/oauth\/consent\?/u);
    // The browser moving to another workspace in another tab doesn't move the grant.
    await asPerson(grace).workspace.switch({ id: grace.organizationId });
    // A consent for another workspace than the page showed is refused.
    const mismatch = await giveConsent(grace, consentUrl, {
      scope: STANDARD,
      workspace: grace.organizationId,
    });
    assert.equal(mismatch.status, 403);
    const callback = await nextUrl(
      await giveConsent(grace, consentUrl, { scope: STANDARD, workspace: second.workspace.id }),
    );
    const tokens = await exchangeCode(authorization, callback);
    const grant = await grantOf(tokens.access_token);
    assert.equal(grant.organizationId, second.workspace.id);
    // The pick is spent: a new authorization stops at the picker again.
    const stored = await db.query.session.findMany({ where: { userId: grace.id } });
    assert.ok(stored.every((row) => row.oauthWorkspaceId === null));
    const again = await authorize(grace, { clientId: await newClientId() });
    assert.match(again.url, /^\/oauth\/workspace/u);
    // A pick of a workspace the person isn't in is refused.
    await assert.rejects(pickWorkspace(grace, randomUUID()), { code: "NOT_FOUND" });
    // Without a page to pick on, the app hears that the person has to act.
    const silent = await authorize(grace, { clientId: await newClientId(), prompt: "none" });
    assert.match(silent.url, /^http:\/\/127\.0\.0\.1:53682\/callback\?error=interaction_required/u);
  });

  test("the consent guard: scopes only up to the person's role, always named, never for another workspace", async () => {
    const owner = await person("Owner");
    const memberPerson = await person("Member");
    const adminPerson = await person("Admin");
    await joinAs(memberPerson, owner.organizationId, "member");
    await joinAs(adminPerson, owner.organizationId, "admin");
    const tryConsent = async (who: SignedUpPerson, scope?: string) => {
      await pickWorkspace(who, owner.organizationId);
      const authorization = await authorize(who, { clientId: await newClientId() });
      const consentUrl = authorization.url.startsWith("/oauth/workspace")
        ? await nextUrl(await continueAuthorization(who, authorization.url))
        : authorization.url;
      return {
        authorization,
        response: await giveConsent(who, consentUrl, { scope, workspace: owner.organizationId }),
      };
    };

    const memberAdmin = await tryConsent(memberPerson, `${STANDARD} settings:manage`);
    assert.equal(memberAdmin.response.status, 403);
    assert.match(await descriptionOf(memberAdmin.response), /Only owners and admins/u);
    const adminDelete = await tryConsent(adminPerson, `${STANDARD} workspace:delete`);
    assert.equal(adminDelete.response.status, 403);
    assert.match(await descriptionOf(adminDelete.response), /Only an owner/u);
    const unnamed = await tryConsent(adminPerson);
    assert.equal(unnamed.response.status, 403);
    assert.match(await descriptionOf(unnamed.response), /name the scopes/u);
    // Nothing was stored by the refused consents.
    assert.deepEqual(await grantsOf(memberPerson.id), []);
    // An admin may allow the admin scopes their role reaches.
    const allowed = await tryConsent(adminPerson, `${STANDARD} settings:manage team:manage`);
    const tokens = await exchangeCode(allowed.authorization, await nextUrl(allowed.response));
    const grant = await grantOf(tokens.access_token);
    assert.ok(grant.scopes.includes("team:manage"));
    // A denial sends the app access_denied and stores nothing.
    await pickWorkspace(memberPerson, owner.organizationId);
    const denied = await authorize(memberPerson, { clientId: await newClientId() });
    const deniedConsent = await nextUrl(await continueAuthorization(memberPerson, denied.url));
    const back = await nextUrl(
      await giveConsent(memberPerson, deniedConsent, { accept: false, workspace: null }),
    );
    assert.match(back, /error=access_denied/u);
  });

  test("a token acts with the grant's current scopes and the person's current role", async () => {
    const owner = await person("Lin");
    const adminPerson = await person("Kai");
    await joinAs(adminPerson, owner.organizationId, "admin");
    await pickWorkspace(adminPerson, owner.organizationId);
    const tokens = await connectApp(adminPerson, {
      organizationId: owner.organizationId,
      scope: `${STANDARD} settings:manage team:manage credentials:manage`,
    });
    const app = await asApp(tokens.access_token);
    await app.workspace.invitations({});
    const granted = await toolNames(tokens.access_token);
    assert.ok(granted.includes("workspace_invite"));

    // Narrowing the grant narrows the live token.
    await db
      .update(oauthConsent)
      .set({ scopes: ["records:read", "schema:read", "offline_access"] })
      .where(eq(oauthConsent.userId, adminPerson.id));
    const narrowed = await asApp(tokens.access_token);
    await assert.rejects(narrowed.workspace.invitations({}), {
      code: "FORBIDDEN",
      message:
        /This connection doesn't have Admin: manage team \(team:manage\)\. Reconnect the app and allow it\./u,
    });
    await db
      .update(oauthConsent)
      .set({ scopes: ["records:read", "team:manage", "offline_access"] })
      .where(eq(oauthConsent.userId, adminPerson.id));

    // Demoted: the admin tools go, whatever the grant holds; promoted back, only what was granted.
    await setMemberRole(owner.organizationId, adminPerson.id, "member");
    const demoted = await asApp(tokens.access_token);
    await assert.rejects(demoted.workspace.invitations({}), {
      code: "FORBIDDEN",
      message: /Ask an owner or admin/u,
    });
    const memberTools = await toolNames(tokens.access_token);
    assert.equal(memberTools.includes("workspace_invite"), false);
    await setMemberRole(owner.organizationId, adminPerson.id, "admin");
    const restored = await toolNames(tokens.access_token);
    assert.ok(restored.includes("workspace_invite"));
    assert.equal(restored.includes("workspace_rename"), false);

    // Banned: refused while it lasts.
    await db.update(user).set({ banned: true }).where(eq(user.id, adminPerson.id));
    assert.equal(await works(tokens.access_token), false);
    await db.update(user).set({ banned: false }).where(eq(user.id, adminPerson.id));
    assert.equal(await works(tokens.access_token), true);

    // A token for another resource doesn't work here.
    await db
      .update(oauthAccessToken)
      .set({ resources: ["https://elsewhere.example/api"] })
      .where(eq(oauthAccessToken.userId, adminPerson.id));
    assert.deepEqual(await authenticateOAuthToken(tokens.access_token), {
      message: "This access token isn't for this MCP server.",
      ok: false,
    });

    // A token whose grant is gone says so; an expired one says that first; an unknown one, that.
    await db
      .update(oauthAccessToken)
      .set({ resources: [MCP_RESOURCE] })
      .where(eq(oauthAccessToken.userId, adminPerson.id));
    await db.delete(oauthConsent).where(eq(oauthConsent.userId, adminPerson.id));
    assert.deepEqual(await authenticateOAuthToken(tokens.access_token), {
      message: "This app's connection was revoked. Connect it again.",
      ok: false,
    });
    await db
      .update(oauthAccessToken)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(oauthAccessToken.userId, adminPerson.id));
    assert.deepEqual(await authenticateOAuthToken(tokens.access_token), {
      message: "This access token has expired or was revoked.",
      ok: false,
    });
    assert.deepEqual(await authenticateOAuthToken("deo_not-a-token"), {
      message: "Invalid access token.",
      ok: false,
    });
  });

  test("the instructions say which scopes the connection lacks and how to get them", async () => {
    const owner = await person("Ivy");
    const memberPerson = await person("Moe");
    await joinAs(memberPerson, owner.organizationId, "member");
    await pickWorkspace(memberPerson, owner.organizationId);
    const tokens = await connectApp(memberPerson, {
      organizationId: owner.organizationId,
      scope: "records:read offline_access",
    });
    const text = await mcpInstructions(oauthWorkspace(await grantOf(tokens.access_token)));
    assert.match(text, /This connection lacks these scopes/u);
    assert.match(text, /Change records \(records:write\).*Reconnect the app and allow it\./u);
    assert.match(
      text,
      /Admin: manage team \(team:manage\).*Only an owner or admin can allow it, on an app they connect themselves, so this connection can't get it\./u,
    );
    assert.match(
      text,
      /Owner: delete workspace \(workspace:delete\).*Only an owner can allow it, on an app they connect themselves/u,
    );
    // Their app is refused leaving for them with the same words, not told to reconnect.
    const app = await asApp(tokens.access_token);
    await assert.rejects(app.workspace.leave({}), {
      code: "FORBIDDEN",
      message:
        /^This connection doesn't have Admin: manage team \(team:manage\)\. Only an owner or admin can allow it, on an app they connect themselves, so this connection can't get it\.$/u,
    });
    // A member's grant has no admin effect: their tool list is the standard one at most.
    const tools = await toolNames(tokens.access_token);
    assert.equal(
      tools.length,
      agentToolsFor({ actor: APP, role: "member", scopes: ["records:read"] }).length,
    );
  });

  test("connected apps: members see and revoke their own, admins everyone's; revoking ends the tokens and the keys made through them", async () => {
    const owner = await person("Rosa");
    const memberPerson = await person("Tom");
    await joinAs(memberPerson, owner.organizationId, "member");
    await pickWorkspace(memberPerson, owner.organizationId);
    const memberTokens = await connectApp(memberPerson, {
      organizationId: owner.organizationId,
      scope: "records:read offline_access",
    });
    await pickWorkspace(owner, owner.organizationId);
    const ownerTokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: `${STANDARD} credentials:manage`,
    });
    const ownerApp = await asApp(ownerTokens.access_token);
    const listed = await ownerApp.connectedApps.list({});
    assert.equal(listed.apps.length, 2);
    const mine = listed.apps.find((app) => app.isYours);
    assert.ok(mine?.lastUsedAt);
    assert.equal(mine.verifiedDomain, null);
    const theirs = listed.apps.find((app) => !app.isYours);
    assert.equal(theirs?.personEmail, memberPerson.email);
    assert.ok(theirs);
    // A member's session (in that workspace) sees only their own.
    await asPerson(memberPerson).workspace.switch({ id: owner.organizationId });
    const memberView = await asPerson(memberPerson).connectedApps.list({});
    assert.deepEqual(
      memberView.apps.map((app) => app.id),
      [theirs.id],
    );

    // Keys made through the owner's grant: a child, and a grandchild made with the child.
    const child = await ownerApp.apiKeys.create({
      name: "Child",
      scopes: ["records:read", "credentials:manage"],
    });
    const ownerGrant = await grantOf(ownerTokens.access_token);
    assert.equal(child.apiKey.issuedByName, ownerGrant.name);
    await assert.rejects(
      ownerApp.apiKeys.create({ name: "Too much", scopes: ["settings:manage"] }),
      { code: "FORBIDDEN", message: /This connection doesn't have Admin: manage settings/u },
    );
    const stored = await db.query.apiKey.findFirst({ where: { id: child.apiKey.id } });
    assert.equal(stored?.issuedByConsentId, mine.id);
    const grandchild = await asKey(child.token).apiKeys.create({
      name: "Grandchild",
      scopes: ["records:read"],
    });
    const unrelated = await createApiKey(
      createWorkspaceContext({
        actor: { id: owner.id, name: "Rosa", type: "user" },
        organizationId: owner.organizationId,
        role: "owner",
        userId: owner.id,
      }),
      { name: "Unrelated", scopes: ["records:read"] },
    );

    // A member can't revoke another person's grant; the owner can revoke theirs.
    const memberApp = await asApp(memberTokens.access_token);
    await assert.rejects(memberApp.connectedApps.list({}), {
      code: "FORBIDDEN",
      message: /credentials:manage/u,
    });
    await assert.rejects(asPerson(memberPerson).connectedApps.revoke({ app: mine.id }), {
      code: "FORBIDDEN",
      message: /Only owners and admins/u,
    });
    // Both apps registered as "Test MCP client": by name, the owner must say which (its id).
    await assert.rejects(ownerApp.connectedApps.revoke({ app: "test mcp client" }), {
      code: "BAD_REQUEST",
      message: /2 connected apps are named/u,
    });
    await ownerApp.connectedApps.revoke({ app: theirs.id });
    assert.equal(await works(memberTokens.access_token), false);

    // Revoking its own grant (named by the app's name, now the only one) ends the calling app,
    // and the keys made through it; others stay.
    await ownerApp.connectedApps.revoke({ app: "Test MCP client" });
    assert.equal(await works(ownerTokens.access_token), false);
    assert.equal(await isRevoked(child.apiKey.id), true);
    assert.equal(await isRevoked(grandchild.apiKey.id), true);
    assert.equal(await isRevoked(unrelated.apiKey.id), false);
    assert.deepEqual(await grantsOf(owner.id), []);
    assert.deepEqual(
      await db.query.oauthRefreshToken.findMany({ where: { userId: owner.id } }),
      [],
    );
    const refreshed = await authFetch("/oauth2/token", {
      body: new URLSearchParams({
        client_id: ownerTokens.clientId,
        grant_type: "refresh_token",
        refresh_token: ownerTokens.refresh_token ?? "",
      }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    });
    assert.equal(refreshed.status, 400);
    assert.equal(await oauthGrantStillValid(mine.id, owner.organizationId, []), false);
  });

  test("a grant of another workspace is NOT_FOUND, and stays", async () => {
    const a = await person("Avery");
    const b = await person("Blake");
    await pickWorkspace(b, b.organizationId);
    await connectApp(b, { organizationId: b.organizationId, scope: "records:read offline_access" });
    const [bGrant] = await grantsOf(b.id);
    assert.ok(bGrant);
    await assert.rejects(asPerson(a).connectedApps.revoke({ app: bGrant.id }), {
      code: "NOT_FOUND",
    });
    const bGrants = await grantsOf(b.id);
    assert.equal(bGrants.length, 1);
    assert.equal(await oauthGrantStillValid(bGrant.id, a.organizationId, []), false);
    assert.equal(await oauthGrantStillValid(bGrant.id, b.organizationId, []), true);
  });

  test("narrowing a grant revokes the keys made through it that hold more, and ends its runs that do", async () => {
    const owner = await person("Nia");
    await pickWorkspace(owner, owner.organizationId);
    const wide = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: `${STANDARD} credentials:manage`,
    });
    const app = await asApp(wide.access_token);
    const admin = await app.apiKeys.create({
      name: "Admin child",
      scopes: ["records:read", "credentials:manage"],
    });
    const adminGrandchild = await asKey(admin.token).apiKeys.create({
      name: "Admin grandchild",
      scopes: ["records:read", "credentials:manage"],
    });
    const reader = await app.apiKeys.create({ name: "Reader child", scopes: ["records:read"] });
    const [grant] = await grantsOf(owner.id);
    assert.ok(grant);
    assert.equal(
      await oauthGrantStillValid(grant.id, owner.organizationId, ["credentials:manage"]),
      true,
    );

    // A call authenticated before the narrowing, making a key after it.
    const authenticatedBefore = routerClientFor({
      grant: await grantOf(wide.access_token),
      kind: "oauth",
    });

    // The person reconnects the same app and allows only the standard scopes.
    await connectApp(
      owner,
      { organizationId: owner.organizationId, scope: STANDARD },
      wide.clientId,
    );
    assert.equal(await isRevoked(admin.apiKey.id), true);
    assert.equal(await isRevoked(adminGrandchild.apiKey.id), true);
    assert.equal(await isRevoked(reader.apiKey.id), false);
    // Work started with a scope the grant no longer holds stops; within it, it goes on.
    assert.equal(
      await oauthGrantStillValid(grant.id, owner.organizationId, ["credentials:manage"]),
      false,
    );
    assert.equal(
      await oauthGrantStillValid(grant.id, owner.organizationId, ["records:read"]),
      true,
    );
    // A key is checked against the grant as it is when stored, not when the call came in.
    await assert.rejects(
      authenticatedBefore.apiKeys.create({ name: "Late", scopes: ["credentials:manage"] }),
      { code: "FORBIDDEN", message: /doesn't have Admin: manage credentials .* any more/u },
    );
  });

  test("leaving, being removed and deleting the workspace end the person's grants", async () => {
    const owner = await person("Noor");
    const leaver = await person("Lea");
    const removed = await person("Rui");
    // Leaving through an app takes team:manage, which only an owner or admin can allow.
    await joinAs(leaver, owner.organizationId, "admin");
    await joinAs(removed, owner.organizationId, "member");
    const connect = async (who: SignedUpPerson, scope: string) => {
      await pickWorkspace(who, owner.organizationId);
      return await connectApp(who, { organizationId: owner.organizationId, scope });
    };
    const leaving = await connect(leaver, "records:read team:manage offline_access");
    const leavingKeyHolder = await connect(removed, "records:read offline_access");
    // An app leaving for its person: it gets the answer, then its token is dead.
    const leavingApp = await asApp(leaving.access_token);
    await leavingApp.workspace.leave({});
    assert.equal(await works(leaving.access_token), false);
    assert.deepEqual(await grantsOf(leaver.id), []);
    await asPerson(owner).workspace.removeMember({ email: removed.email });
    assert.equal(await works(leavingKeyHolder.access_token), false);
    assert.deepEqual(await grantsOf(removed.id), []);
    // Deleting the workspace deletes the grants made for it, with their tokens.
    await pickWorkspace(owner, owner.organizationId);
    const ownerTokens = await connect(owner, "records:read offline_access");
    const team = await db.query.organization.findFirst({ where: { id: owner.organizationId } });
    await asPerson(owner).workspace.delete({ confirmName: team?.name ?? "" });
    assert.equal(await works(ownerTokens.access_token), false);
    assert.deepEqual(
      await db.query.oauthConsent.findMany({ where: { referenceId: owner.organizationId } }),
      [],
    );
    assert.deepEqual(
      await db.query.oauthAccessToken.findMany({ where: { referenceId: owner.organizationId } }),
      [],
    );
  });

  test("a password reset revokes the person's sessions, grants and the keys made through them; other keys stay", async () => {
    const owner = await person("Sam");
    await pickWorkspace(owner, owner.organizationId);
    const tokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: "records:read credentials:manage offline_access",
    });
    const app = await asApp(tokens.access_token);
    const issued = await app.apiKeys.create({
      name: "Through the app",
      scopes: ["records:read"],
    });
    const own = await createApiKey(
      createWorkspaceContext({
        actor: { id: owner.id, name: "Sam", type: "user" },
        organizationId: owner.organizationId,
        role: "owner",
        userId: owner.id,
      }),
      { name: "Sam's script", scopes: ["records:read"] },
    );
    await getAuth().api.requestPasswordReset({ body: { email: owner.email, redirectTo: "/" } });
    const [reset] = await db
      .select({ identifier: verification.identifier })
      .from(verification)
      .where(eq(verification.value, owner.id));
    const token = reset?.identifier.replace(/^reset-password:/u, "");
    assert.ok(token);
    await getAuth().api.resetPassword({ body: { newPassword: "a-new-password-123", token } });
    assert.equal(await works(tokens.access_token), false);
    assert.deepEqual(await grantsOf(owner.id), []);
    assert.equal(await isRevoked(issued.apiKey.id), true);
    assert.equal(await isRevoked(own.apiKey.id), false);
    assert.deepEqual(await db.query.session.findMany({ where: { userId: owner.id } }), []);
  });

  test("the provider's own consent and client endpoints answer 404", async () => {
    const owner = await person("Pat");
    for (const path of DISABLED_OAUTH_PATHS) {
      const cookie = owner.headers.get("cookie") ?? "";
      const posted = await authFetch(path, {
        body: JSON.stringify({ client_id: "x", id: "x", update: { scopes: ["workspace:delete"] } }),
        headers: { "content-type": "application/json", cookie },
        method: "POST",
      });
      assert.equal(posted.status, 404, `POST ${path}`);
      const read = await authFetch(`${path}?id=x&client_id=x`, { headers: { cookie } });
      assert.equal(read.status, 404, `GET ${path}`);
    }
    for (const path of ["/oauth2/update-consent", "/oauth2/get-consents", "/oauth2/get-clients"]) {
      assert.ok(DISABLED_OAUTH_PATHS.includes(path), path);
    }
  });

  test("each connection is held to its own request limit on /api/mcp", async () => {
    const owner = await person("Quinn");
    await pickWorkspace(owner, owner.organizationId);
    const tokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: "records:read offline_access",
    });
    const { consentId } = await grantOf(tokens.access_token);
    await db.insert(rateLimit).values({
      count: RATE_LIMITS.credential.max,
      id: randomUUID(),
      key: credentialLimitKey(consentId),
      lastRequest: Date.now(),
    });
    const response = await mcpCall(tokens.access_token, "ping");
    assert.equal(response.status, 429);
    await db.delete(rateLimit).where(eq(rateLimit.key, credentialLimitKey(consentId)));
  });

  test("excluded procedures refuse a connected app with their reason", async () => {
    const owner = await person("Uma");
    await pickWorkspace(owner, owner.organizationId);
    const tokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: STANDARD,
    });
    const app = await asApp(tokens.access_token);
    await assert.rejects(app.connectedApps.pickWorkspace({ workspace: owner.organizationId }), {
      code: "FORBIDDEN",
      message: /approving an OAuth connection/u,
    });
    await assert.rejects(app.workspace.list({}), {
      code: "FORBIDDEN",
      message: /other workspaces/u,
    });
    await assert.rejects(app.agent.listThreads({}), {
      code: "FORBIDDEN",
      message: /chat threads/u,
    });
    // The tokens are for /api/mcp only: /api/v1 and /api/orpc refuse them, cookie or not.
    const context = await createORPCContext({
      headers: new Headers({
        authorization: `Bearer ${tokens.access_token}`,
        cookie: owner.headers.get("cookie") ?? "",
      }),
    });
    assert.equal(context.principal.kind, "rejected");
    await assert.rejects(routerClientFor(context.principal).workspace.get({}), {
      code: "UNAUTHORIZED",
      message: /for the MCP server \(\/api\/mcp\) only/u,
    });
  });
});
