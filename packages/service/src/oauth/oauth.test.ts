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
  rateLimit,
  user,
  verification,
} from "@repo/db/drizzle-schema-auth";
import { call, getRouter, Procedure } from "@orpc/server";
import { z } from "zod";

import { agentToolsFor } from "../agent-tools/registry";
import { createApiKey } from "../api-keys/api-keys";
import { getAuth } from "../auth/auth";
import { DISABLED_OAUTH_PATHS } from "../auth/oauth";
import { handleMcpRequest } from "../mcp/server";
import { agentInstructions } from "../mcp/instructions";
import { hashApprovalInput } from "../agent/approval-requests";
import type { ORPCContext } from "../orpc-context";
import { createORPCContext } from "../orpc-context";
import { appRouter } from "../root-router";
import { credentialLimitKey, RATE_LIMITS } from "../rate-limit";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { asKey, asPerson, removePeople, signUp } from "../testing/people";
import {
  authFetch,
  authorize,
  connectApp,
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
import { answerOnceApproved, approvedRun, failureOf } from "../testing/approvals";
import { routerClientFor } from "../testing/router-client";
import { pickOf, pickRefusal, WORKSPACE_PARAM } from "./workspace-pick";
import { closeTestPools, setMemberRole } from "../testing/workspace-fixture";
import { credentialWorkspace, sessionWorkspace } from "../workspace/workspace-context";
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
  OAUTH_ISSUER,
} from "./oauth-auth";

/** What the consent page posts for each level: every level up to it, and refresh tokens. */
const READ = "read offline_access";
const STANDARD = "read write offline_access";
const ADMIN = "read write admin offline_access";

const joinAs = async (person: SignedUpPerson, organizationId: string, role: MemberRole) => {
  await db
    .insert(member)
    .values({ createdAt: new Date(), id: randomUUID(), organizationId, role, userId: person.id });
};

const APP = { id: "app", name: "Test MCP client via someone", type: "oauth" } as const;

const createdKey = z.object({
  apiKey: z.object({ id: z.string(), issuedByName: z.string().nullable() }),
  token: z.string(),
});

const grantOf = async (token: string): Promise<OAuthPrincipal> => {
  const result = await authenticateOAuthToken(token);
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.grant;
};

const works = async (token: string) => {
  const result = await authenticateOAuthToken(token);
  return result.ok;
};

const asApp = async (token: string) =>
  routerClientFor({ grant: await grantOf(token), kind: "oauth" });

const mcpCall = (authorization: string, proof?: string, method = "ping") => {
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
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method }),
      headers,
      method: "POST",
    }),
  );
};

const toolsListSchema = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

const toolNames = async (token: string) => {
  const response = await mcpCall(`Bearer ${token}`, undefined, "tools/list");
  assert.equal(response.status, 200);
  return toolsListSchema.parse(await response.json()).result.tools.map((tool) => tool.name);
};

const isRevoked = async (keyId: string) => {
  const row = await db.query.apiKeyIssuer.findFirst({ where: { keyId } });
  return Boolean(row?.revokedAt);
};

const grantsOf = (userId: string) => db.query.oauthConsent.findMany({ where: { userId } });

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
    await removePeople(people.map((each) => each.id));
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
    assert.deepEqual(prm.scopes_supported, ["read", "write", "admin", "offline_access"]);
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

  test("/api/mcp challenges an unknown OAuth token as invalid", async () => {
    const bad = await mcpCall("Bearer deo_not-a-token");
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
    const served = await mcpCall(`DPoP ${token}`, proof);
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
      const response = await mcpCall(authorization, proofJwt);
      assert.equal(response.status, 401, `${authorization.split(" ")[0]} ${error}`);
      assert.match(
        response.headers.get("www-authenticate") ?? "",
        new RegExp(`^DPoP algs="[^"]*ES256[^"]*", error="${error}"`, "u"),
      );
    }

    // A token bound to no key, and an API key, are bearer tokens: the DPoP scheme is refused.
    const plain = await connectApp(dee, { organizationId: dee.organizationId, scope: STANDARD });
    assert.equal(plain.token_type, "Bearer");
    const plainAsBearer = await mcpCall(`Bearer ${plain.access_token}`);
    assert.equal(plainAsBearer.status, 200);
    const plainAsDpop = await mcpCall(
      `DPoP ${plain.access_token}`,
      key.proof("POST", MCP_RESOURCE, plain.access_token),
    );
    assert.equal(plainAsDpop.status, 401);
    assert.match(
      plainAsDpop.headers.get("www-authenticate") ?? "",
      /^DPoP .*error="invalid_token"/u,
    );
    const { token: apiKey } = await createApiKey(
      sessionWorkspace({ id: dee.id, name: "Dee" }, dee.organizationId, "owner"),
      { name: "Dee's script", scope: "read" },
    );
    const keyAsDpop = await mcpCall(`DPoP ${apiKey}`, key.proof("POST", MCP_RESOURCE, apiKey));
    assert.equal(keyAsDpop.status, 401);
    assert.match(keyAsDpop.headers.get("www-authenticate") ?? "", /^DPoP .*error="invalid_token"/u);
    const keyAsBearer = await mcpCall(`Bearer ${apiKey}`);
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

  test("one workspace: no picker; the grant acts as the person there with the scope they picked", async () => {
    const ada = await person("Ada");
    const clientId = await newClientId();
    const authorization = await authorize(ada, { clientId });
    assert.match(authorization.url, /^\/oauth\/consent\?/u);
    const callback = await nextUrl(await giveConsent(ada, authorization.url, { scope: STANDARD }));
    const tokens = await exchangeCode(authorization, callback);
    assert.ok(tokens.access_token.startsWith("deo_"));
    assert.ok(tokens.refresh_token);
    const grant = await grantOf(tokens.access_token);
    assert.equal(grant.organizationId, ada.organizationId);
    assert.equal(grant.userId, ada.id);
    assert.equal(grant.role, "owner");
    assert.equal(grant.scope, "write");
    assert.match(grant.name, /^Test MCP client \(unverified\) via Ada$/u);
    // The write tools, for an owner: none of the admin ones.
    const names = await toolNames(tokens.access_token);
    assert.equal(
      names.length,
      agentToolsFor({ actor: APP, role: "owner", scope: grant.scope }).length,
    );
    assert.equal(names.length, 46);
    assert.equal(names.includes("workspace_rename"), false);
    // Changes are recorded as the app acting for the person.
    const app = await asApp(tokens.access_token);
    const { workspace } = await app.workspace.get({ workspace: ada.slug });
    assert.equal(workspace.id, ada.organizationId);
  });

  test("several workspaces: the picker's link names one in the request, which the consent is bound to", async () => {
    const grace = await person("Grace");
    const { workspace: second } = await asPerson(grace).workspace.create({
      name: "Grace's second",
    });
    const authorization = await authorize(grace, { clientId: await newClientId() });
    assert.match(authorization.url, /^\/oauth\/workspace\?/u);
    // The picker's link: the same authorization again, naming the workspace.
    const consentUrl = await pickWorkspace(grace, authorization.url, second.slug);
    assert.match(consentUrl, /^\/oauth\/consent\?/u);
    const signed = new URLSearchParams(consentUrl.slice(consentUrl.indexOf("?") + 1));
    assert.equal(
      signed.get(WORKSPACE_PARAM),
      second.slug,
      "the consent page's signed query names it",
    );
    // Its signature covers the pick: a consent naming another workspace doesn't verify.
    const forged = new URLSearchParams(signed);
    forged.set(WORKSPACE_PARAM, grace.slug);
    const tampered = await giveConsent(grace, consentUrl, {
      oauth_query: forged.toString(),
      scope: STANDARD,
    });
    assert.equal(tampered.status, 400);
    assert.deepEqual(await grantsOf(grace.id), []);
    const callback = await nextUrl(await giveConsent(grace, consentUrl, { scope: STANDARD }));
    const tokens = await exchangeCode(authorization, callback);
    const grant = await grantOf(tokens.access_token);
    assert.equal(grant.organizationId, second.id);
    // Nothing is kept for the next one: a new authorization stops at the picker again.
    const again = await authorize(grace, { clientId: await newClientId() });
    assert.match(again.url, /^\/oauth\/workspace/u);
    // A workspace the person isn't in is no pick: back to the picker, never a consent for it.
    const stranger = await person("Stranger");
    assert.match(await pickWorkspace(grace, again.url, stranger.slug), /^\/oauth\/workspace\?/u);
    // An app may name one of the person's workspaces itself: that only spares the picker.
    const named = await authorize(grace, { clientId: await newClientId(), workspace: second.slug });
    assert.match(named.url, /^\/oauth\/consent\?/u);
    // Without a page to pick on, the app hears that the person has to act.
    const silent = await authorize(grace, { clientId: await newClientId(), prompt: "none" });
    assert.match(silent.url, /^http:\/\/127\.0\.0\.1:53682\/callback\?error=interaction_required/u);
  });

  test("the pick follows the request and the person's workspaces now", async () => {
    const ada = await person("Ada");
    const only = await pickOf(ada.id, null);
    assert.ok(only.kind === "picked", only.kind);
    assert.equal(only.workspace.id, ada.organizationId);
    assert.equal(only.workspace.slug, ada.slug);
    assert.equal(only.workspace.role, "owner");
    const { workspace: second } = await asPerson(ada).workspace.create({ name: "Ada's second" });
    assert.deepEqual(await pickOf(ada.id, null), { kind: "choose" });
    const named = await pickOf(ada.id, `${WORKSPACE_PARAM}=${second.slug}`);
    assert.ok(named.kind === "picked", named.kind);
    assert.equal(named.workspace.id, second.id);
    const stranger = await person("Stranger");
    assert.deepEqual(await pickOf(ada.id, `${WORKSPACE_PARAM}=${stranger.slug}`), {
      kind: "not-member",
    });
    const memberships = await db.delete(member).where(eq(member.userId, ada.id)).returning();
    try {
      assert.deepEqual(await pickOf(ada.id, null), { kind: "none" });
      assert.deepEqual(await pickOf(ada.id, `${WORKSPACE_PARAM}=${second.slug}`), {
        kind: "none",
      });
    } finally {
      await db.insert(member).values(memberships);
    }
  });

  test("removed after the consent page opened: the consent is refused and the picker continues the request", async () => {
    const owner = await person("Ife");
    const memberPerson = await person("Jo");
    await joinAs(memberPerson, owner.organizationId, "member");
    const authorization = await authorize(memberPerson, {
      clientId: await newClientId(),
      workspace: owner.slug,
    });
    const consentUrl = authorization.url;
    assert.match(consentUrl, /^\/oauth\/consent\?/u);
    await asPerson(owner).workspace.removeMember({
      email: memberPerson.email,
      workspace: owner.slug,
    });
    const query = consentUrl.slice(consentUrl.indexOf("?") + 1);
    assert.deepEqual(await pickOf(memberPerson.id, query), { kind: "not-member" });
    const refused = await giveConsent(memberPerson, consentUrl, { scope: STANDARD });
    assert.equal(refused.status, 403);
    assert.equal(await descriptionOf(refused), pickRefusal({ kind: "not-member" }));
    assert.deepEqual(await grantsOf(memberPerson.id), []);
    // The consent page sends this pick to the picker with its query, whose links go on from it.
    assert.match(
      await pickWorkspace(memberPerson, consentUrl, memberPerson.slug),
      /^\/oauth\/consent\?/u,
    );
  });

  test("the consent guard: a scope only up to the person's role's ceiling there, and always named", async () => {
    const owner = await person("Owner");
    const memberPerson = await person("Member");
    const adminPerson = await person("Admin");
    await joinAs(memberPerson, owner.organizationId, "member");
    await joinAs(adminPerson, owner.organizationId, "admin");
    const consentPage = async (who: SignedUpPerson) => {
      const authorization = await authorize(who, { clientId: await newClientId() });
      return { authorization, url: await pickWorkspace(who, authorization.url, owner.slug) };
    };
    const tryConsent = async (who: SignedUpPerson, scope?: string) => {
      const page = await consentPage(who);
      return {
        authorization: page.authorization,
        response: await giveConsent(who, page.url, { scope }),
      };
    };

    const memberAdmin = await tryConsent(memberPerson, ADMIN);
    assert.equal(memberAdmin.response.status, 403);
    assert.match(
      await descriptionOf(memberAdmin.response),
      /^Only owners and admins can allow Admin \(admin\)\.$/u,
    );
    for (const scope of [undefined, "offline_access"]) {
      const unnamed = await tryConsent(adminPerson, scope);
      assert.equal(unnamed.response.status, 403, scope);
      assert.match(await descriptionOf(unnamed.response), /name the scope/u);
    }
    // Nothing was stored by the refused consents.
    assert.deepEqual(await grantsOf(memberPerson.id), []);
    assert.deepEqual(await grantsOf(adminPerson.id), []);
    // An admin may allow admin, which their role reaches.
    const allowed = await tryConsent(adminPerson, ADMIN);
    const tokens = await exchangeCode(allowed.authorization, await nextUrl(allowed.response));
    const grant = await grantOf(tokens.access_token);
    assert.equal(grant.organizationId, owner.organizationId);
    assert.equal(grant.scope, "admin");
    // A denial sends the app access_denied and stores nothing.
    const denied = await consentPage(memberPerson);
    const back = await nextUrl(await giveConsent(memberPerson, denied.url, { accept: false }));
    assert.match(back, /error=access_denied/u);
  });

  test("a token acts with the grant's current scope and the person's current role", async () => {
    const owner = await person("Lin");
    const adminPerson = await person("Kai");
    await joinAs(adminPerson, owner.organizationId, "admin");
    const tokens = await connectApp(adminPerson, {
      organizationId: owner.organizationId,
      scope: ADMIN,
    });
    const app = await asApp(tokens.access_token);
    await app.workspace.invitations({ workspace: owner.slug });
    const granted = await toolNames(tokens.access_token);
    assert.ok(granted.includes("workspace_invite"));

    // Narrowing the grant narrows the live token.
    await db
      .update(oauthConsent)
      .set({ scopes: ["read", "write", "offline_access"] })
      .where(eq(oauthConsent.userId, adminPerson.id));
    const narrowed = await asApp(tokens.access_token);
    await assert.rejects(narrowed.workspace.invitations({ workspace: owner.slug }), {
      code: "FORBIDDEN",
      message:
        /^This connection doesn't have the Admin scope \(admin\)\. Reconnect the app and allow it\.$/u,
    });
    // A grant naming no level holds nothing the token can act with.
    await db
      .update(oauthConsent)
      .set({ scopes: ["records:read", "team:manage", "offline_access"] })
      .where(eq(oauthConsent.userId, adminPerson.id));
    assert.deepEqual(await authenticateOAuthToken(tokens.access_token), {
      message: "This app's connection has no scope it can act with. Connect it again.",
      ok: false,
    });
    await db
      .update(oauthConsent)
      .set({ scopes: ["read", "write", "admin", "offline_access"] })
      .where(eq(oauthConsent.userId, adminPerson.id));

    // Demoted: the admin tools go, whatever the grant holds; promoted back, they return.
    await setMemberRole(owner.organizationId, adminPerson.id, "member");
    const demoted = await asApp(tokens.access_token);
    await assert.rejects(demoted.workspace.invitations({ workspace: owner.slug }), {
      code: "FORBIDDEN",
      message: /Ask an owner or admin/u,
    });
    const memberTools = await toolNames(tokens.access_token);
    assert.equal(memberTools.includes("workspace_invite"), false);
    await setMemberRole(owner.organizationId, adminPerson.id, "admin");
    const restored = await toolNames(tokens.access_token);
    assert.ok(restored.includes("workspace_invite"));
    assert.equal(restored.includes("workspace_delete"), false, "an owner's only");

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
    const tokens = await connectApp(memberPerson, {
      organizationId: owner.organizationId,
      scope: READ,
    });
    const text = await agentInstructions(
      credentialWorkspace({ grant: await grantOf(tokens.access_token), kind: "oauth" }),
    );
    assert.match(
      text,
      /^This connection acts with the Read scope \(read\), so the tools that need more aren't listed:$/mu,
    );
    assert.match(text, /^- Write \(write\): .* Reconnect the app and allow it\.$/mu);
    assert.match(text, /^- Admin \(admin\): .* Only owners and admins hold it\.$/mu);
    // Their app is refused leaving for them with the same words.
    const app = await asApp(tokens.access_token);
    await assert.rejects(app.workspace.leave({ workspace: owner.slug }), {
      code: "FORBIDDEN",
      message:
        /^This connection doesn't have the Write scope \(write\)\. Reconnect the app and allow it\.$/u,
    });
    const tools = await toolNames(tokens.access_token);
    assert.equal(tools.length, agentToolsFor({ actor: APP, role: "member", scope: "read" }).length);
  });

  test("connected apps: members see and revoke their own, admins everyone's; revoking ends the tokens and the keys made through them", async () => {
    const owner = await person("Rosa");
    const memberPerson = await person("Tom");
    await joinAs(memberPerson, owner.organizationId, "member");
    const memberTokens = await connectApp(memberPerson, {
      organizationId: owner.organizationId,
      scope: READ,
    });
    const ownerTokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: ADMIN,
    });
    const ownerApp = await asApp(ownerTokens.access_token);
    const listed = await ownerApp.connectedApps.list({ workspace: owner.slug });
    assert.equal(listed.apps.length, 2);
    const mine = listed.apps.find((app) => app.isYours);
    assert.ok(mine?.lastUsedAt);
    assert.equal(mine.verifiedDomain, null);
    const theirs = listed.apps.find((app) => !app.isYours);
    assert.equal(theirs?.personEmail, memberPerson.email);
    assert.ok(theirs);
    // A member's session (in that workspace) sees only their own.
    const memberView = await asPerson(memberPerson).connectedApps.list({ workspace: owner.slug });
    assert.deepEqual(
      memberView.apps.map((app) => app.id),
      [theirs.id],
    );

    // Keys made through the owner's grant, once the owner approves: a child, and a grandchild
    // made with the child.
    const asOwner = asPerson(owner);
    const child = createdKey.parse(
      await answerOnceApproved(
        ownerApp,
        asOwner,
        owner.slug,
        ownerApp.apiKeys.create({ name: "Child", scope: "admin", workspace: owner.slug }),
      ),
    );
    const ownerGrant = await grantOf(ownerTokens.access_token);
    assert.equal(child.apiKey.issuedByName, ownerGrant.name);
    const stored = await db.query.apiKeyIssuer.findFirst({ where: { keyId: child.apiKey.id } });
    assert.equal(stored?.issuedByConsentId, mine.id);
    const childKey = asKey(child.token);
    const grandchild = createdKey.parse(
      await answerOnceApproved(
        childKey,
        asOwner,
        owner.slug,
        childKey.apiKeys.create({ name: "Grandchild", scope: "read", workspace: owner.slug }),
      ),
    );
    const unrelated = await createApiKey(
      sessionWorkspace({ id: owner.id, name: "Rosa" }, owner.organizationId, "owner"),
      { name: "Unrelated", scope: "read" },
    );

    // A member can't revoke another person's grant; the owner can revoke theirs.
    const memberApp = await asApp(memberTokens.access_token);
    await assert.rejects(memberApp.connectedApps.list({ workspace: owner.slug }), {
      code: "FORBIDDEN",
      message: /\(write\)/u,
    });
    await assert.rejects(
      asPerson(memberPerson).connectedApps.revoke({ app: mine.id, workspace: owner.slug }),
      {
        code: "FORBIDDEN",
        message: /Only workspace owners and admins can disconnect another person's app/u,
      },
    );
    // Seeing and disconnecting everyone's apps is admin work: an owner's write key does only its
    // own person's.
    const ownerWrite = await createApiKey(
      sessionWorkspace({ id: owner.id, name: "Rosa" }, owner.organizationId, "owner"),
      { name: "Writer", scope: "write" },
    );
    const writeKey = asKey(ownerWrite.token);
    const writeView = await writeKey.connectedApps.list({ workspace: owner.slug });
    assert.deepEqual(
      writeView.apps.map((app) => app.id),
      [mine.id],
    );
    const notTheirs = await approvedRun(
      asOwner,
      owner.slug,
      writeKey.connectedApps.revoke({ app: theirs.id, workspace: owner.slug }),
    );
    assert.equal(
      failureOf(notTheirs),
      "This key doesn't have the Admin scope (admin). Create a key with it.",
    );
    // Both apps registered as "Test MCP client": by name, the owner must say which (its id).
    const ambiguous = await approvedRun(
      asOwner,
      owner.slug,
      ownerApp.connectedApps.revoke({ app: "test mcp client", workspace: owner.slug }),
    );
    assert.match(failureOf(ambiguous), /2 connected apps are named/u);
    const disconnected = await approvedRun(
      asOwner,
      owner.slug,
      ownerApp.connectedApps.revoke({ app: theirs.id, workspace: owner.slug }),
    );
    assert.deepEqual(disconnected.run, { outcome: null, state: "succeeded" });
    assert.equal(await works(memberTokens.access_token), false);

    // Revoking its own grant (named by the app's name, now the only one) ends the calling app,
    // and the keys made through it; others stay.
    const ended = await approvedRun(
      asOwner,
      owner.slug,
      ownerApp.connectedApps.revoke({ app: "Test MCP client", workspace: owner.slug }),
    );
    assert.deepEqual(ended.run, { outcome: null, state: "succeeded" });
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
  });

  test("an app's approved change runs with the scope its token asked with, though its consent holds more", async () => {
    const owner = await person("Uma");
    const other = await person("Vic");
    await joinAs(other, owner.organizationId, "member");
    const othersTokens = await connectApp(other, {
      organizationId: owner.organizationId,
      scope: READ,
    });
    const wide = await connectApp(owner, { organizationId: owner.organizationId, scope: ADMIN });
    const refreshed = await authFetch("/oauth2/token", {
      body: new URLSearchParams({
        client_id: wide.clientId,
        grant_type: "refresh_token",
        refresh_token: wide.refresh_token ?? "",
        resource: MCP_RESOURCE,
        scope: STANDARD,
      }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
    });
    assert.equal(refreshed.status, 200);
    const { access_token: narrow } = z
      .object({ access_token: z.string() })
      .parse(await refreshed.json());
    const narrowed = await grantOf(narrow);
    assert.equal(narrowed.scope, "write", "a refresh asked for less");
    const { apps } = await asPerson(owner).connectedApps.list({ workspace: owner.slug });
    const theirs = apps.find((app) => !app.isYours);
    assert.ok(theirs);

    const app = await asApp(narrow);
    const asked = await approvedRun(
      asPerson(owner),
      owner.slug,
      app.connectedApps.revoke({ app: theirs.id, workspace: owner.slug }),
    );
    assert.equal(
      failureOf(asked),
      "This connection doesn't have the Admin scope (admin). Reconnect the app and allow it.",
    );
    assert.equal(await works(othersTokens.access_token), true, "their app stays connected");
  });

  test("a grant of another workspace is NOT_FOUND, and stays", async () => {
    const a = await person("Avery");
    const b = await person("Blake");
    await connectApp(b, { organizationId: b.organizationId, scope: READ });
    const [bGrant] = await grantsOf(b.id);
    assert.ok(bGrant);
    await assert.rejects(asPerson(a).connectedApps.revoke({ app: bGrant.id, workspace: a.slug }), {
      code: "NOT_FOUND",
    });
    const bGrants = await grantsOf(b.id);
    assert.equal(bGrants.length, 1);
  });

  test("narrowing a grant revokes the keys made through it that hold more", async () => {
    const owner = await person("Nia");
    const wide = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: ADMIN,
    });
    const app = await asApp(wide.access_token);
    const keyMadeBy = async (asker: typeof app, name: string, scope: "admin" | "read") =>
      createdKey.parse(
        await answerOnceApproved(
          asker,
          asPerson(owner),
          owner.slug,
          asker.apiKeys.create({ name, scope, workspace: owner.slug }),
        ),
      );
    const admin = await keyMadeBy(app, "Admin child", "admin");
    const adminGrandchild = await keyMadeBy(asKey(admin.token), "Admin grandchild", "admin");
    const reader = await keyMadeBy(app, "Reader child", "read");

    // The grant as a call authenticated before the narrowing holds it.
    const grantBefore = await grantOf(wide.access_token);

    // The person reconnects the same app and allows only write: their admin consent covers all
    // the app asks for, so only a prompt for consent shows the page again.
    await connectApp(
      owner,
      { organizationId: owner.organizationId, prompt: "consent", scope: STANDARD },
      wide.clientId,
    );
    assert.equal(await isRevoked(admin.apiKey.id), true);
    assert.equal(await isRevoked(adminGrandchild.apiKey.id), true);
    assert.equal(await isRevoked(reader.apiKey.id), false);
    const narrowed = await grantOf(wide.access_token);
    assert.equal(narrowed.scope, "write");
    // A key is checked against the grant as it is when stored, not when the call came in: an
    // approved call whose grant narrowed while it ran.
    const create = getRouter(appRouter, ["apiKeys", "create"]);
    assert.ok(create instanceof Procedure);
    const late = { name: "Late", scope: "admin" };
    const racing: ORPCContext = {
      approval: {
        id: randomUUID(),
        inputHash: hashApprovalInput(late),
        procedure: "apiKeys.create",
      },
      headers: new Headers(),
      principal: { grant: grantBefore, kind: "oauth" },
    };
    await assert.rejects(call(create, { ...late, workspace: owner.slug }, { context: racing }), {
      code: "FORBIDDEN",
      message: /doesn't have Admin \(admin\) any more/u,
    });
  });

  test("leaving, being removed and deleting the workspace end the person's grants", async () => {
    const owner = await person("Noor");
    const leaver = await person("Lea");
    const removed = await person("Rui");
    // Leaving through an app takes the write scope, which a member can allow.
    await joinAs(leaver, owner.organizationId, "member");
    await joinAs(removed, owner.organizationId, "member");
    const connect = (who: SignedUpPerson, scope: string) =>
      connectApp(who, { organizationId: owner.organizationId, scope });
    const leaving = await connect(leaver, STANDARD);
    const leavingKeyHolder = await connect(removed, READ);
    // An app leaving for its person, once the owner approves: its token is dead from then on.
    const leavingApp = await asApp(leaving.access_token);
    const left = await approvedRun(
      asPerson(owner),
      owner.slug,
      leavingApp.workspace.leave({ workspace: owner.slug }),
    );
    assert.deepEqual(left.run, { outcome: null, state: "succeeded" });
    assert.equal(await works(leaving.access_token), false);
    assert.deepEqual(await grantsOf(leaver.id), []);
    await asPerson(owner).workspace.removeMember({ email: removed.email, workspace: owner.slug });
    assert.equal(await works(leavingKeyHolder.access_token), false);
    assert.deepEqual(await grantsOf(removed.id), []);
    // Deleting the workspace deletes the grants made for it, with their tokens.
    const ownerTokens = await connect(owner, READ);
    const team = await db.query.organization.findFirst({ where: { id: owner.organizationId } });
    await asPerson(owner).workspace.delete({
      confirmName: team?.name ?? "",
      workspace: owner.slug,
    });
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
    const tokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: ADMIN,
    });
    const app = await asApp(tokens.access_token);
    const issued = createdKey.parse(
      await answerOnceApproved(
        app,
        asPerson(owner),
        owner.slug,
        app.apiKeys.create({ name: "Through the app", scope: "read", workspace: owner.slug }),
      ),
    );
    const own = await createApiKey(
      sessionWorkspace({ id: owner.id, name: "Sam" }, owner.organizationId, "owner"),
      { name: "Sam's script", scope: "read" },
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

  test("the provider's own consent, client and logout endpoints answer 404", async () => {
    const owner = await person("Pat");
    for (const path of DISABLED_OAUTH_PATHS) {
      const cookie = owner.headers.get("cookie") ?? "";
      const posted = await authFetch(path, {
        body: JSON.stringify({ client_id: "x", id: "x", update: { scopes: ["admin"] } }),
        headers: { "content-type": "application/json", cookie },
        method: "POST",
      });
      assert.equal(posted.status, 404, `POST ${path}`);
      const read = await authFetch(`${path}?id=x&client_id=x`, { headers: { cookie } });
      assert.equal(read.status, 404, `GET ${path}`);
    }
    for (const path of [
      "/oauth2/update-consent",
      "/oauth2/get-consents",
      "/oauth2/get-clients",
      "/oauth2/end-session",
      "/oauth2/end-session/confirm",
    ]) {
      assert.ok(DISABLED_OAUTH_PATHS.includes(path), path);
    }
  });

  test("each connection is held to its own request limit on /api/mcp", async () => {
    const owner = await person("Quinn");
    const tokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: READ,
    });
    const { consentId } = await grantOf(tokens.access_token);
    await db.insert(rateLimit).values({
      count: RATE_LIMITS.credential.max,
      id: randomUUID(),
      key: credentialLimitKey(consentId),
      lastRequest: Date.now(),
    });
    const response = await mcpCall(`Bearer ${tokens.access_token}`);
    assert.equal(response.status, 429);
    await db.delete(rateLimit).where(eq(rateLimit.key, credentialLimitKey(consentId)));
  });

  test("/api/v1 and /api/orpc refuse an app's token, cookie or not: it is for /api/mcp only", async () => {
    const owner = await person("Uma");
    const tokens = await connectApp(owner, {
      organizationId: owner.organizationId,
      scope: STANDARD,
    });
    const context = await createORPCContext({
      headers: new Headers({
        authorization: `Bearer ${tokens.access_token}`,
        cookie: owner.headers.get("cookie") ?? "",
      }),
    });
    assert.equal(context.principal.kind, "rejected");
    await assert.rejects(
      routerClientFor(context.principal).workspace.get({ workspace: owner.slug }),
      {
        code: "UNAUTHORIZED",
        message: /for the MCP server \(\/api\/mcp\) only/u,
      },
    );
  });
});
