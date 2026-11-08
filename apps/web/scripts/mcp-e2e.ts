/**
 * The agent-parity end-to-end run: every agent tool, driven against a running dev server the way
 * agents reach it, by keys with each scope (the owner's and an admin's with admin, one with the
 * default, write, and one with read) and an app connected over OAuth. The agents speak both protocol
 * eras: the default key and the app's first sign-in run the 2025 `initialize` handshake, the rest
 * negotiate the 2026-07-28 revision, and the app's second sign-in holds a DPoP key.
 *
 * Start the dev server, then run this (`pnpm -F web dev` rather than `pnpm dev:web`: turbo passes
 * a task only the environment it declares):
 *
 *   DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true SAMPLE_DATABASE_URL=… pnpm -F web dev
 *   pnpm -F web mcp:e2e
 *
 * `MCP_E2E_ORIGIN` names the dev server (default http://localhost:3000). The run signs up four
 * people from an address of its own (`mcp-e2e/client-address.ts`), gives the workspace the sample
 * database, connects a scratch schema of the dev database (`mcp_e2e`, dropped at the end) and
 * ends by deleting the workspace it built.
 * It fails when any tool went uncalled.
 */
import assert from "node:assert/strict";

import type { Scope } from "@repo/contract/access";
import { DEFAULT_KEY_SCOPE } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { AGENT_TOOLS } from "@repo/service/agent-tools/registry";
import { chromium } from "playwright";
import { z } from "zod";

import type { Era } from "./mcp-e2e/agents";
import { calledTools, connectAgent } from "./mcp-e2e/agents";
import { e2eFetch } from "./mcp-e2e/client-address";
import type { KeyAgent, McpLeg } from "./mcp-e2e/mcp-leg";
import { checkToolLists, leaveAndDelete, runNegatives, runScenario } from "./mcp-e2e/mcp-leg";
import { runOAuthLeg } from "./mcp-e2e/oauth-leg";
import type { Person } from "./mcp-e2e/people";
import { rpc, rpcOk, signUp } from "./mcp-e2e/people";
import { createScratchDatabase, dropScratchDatabase } from "./mcp-e2e/scratch-database";
import { keyTokenOf, membershipOf, workspaceOf } from "./mcp-e2e/shapes";

const origin = process.env.MCP_E2E_ORIGIN ?? "http://localhost:3000";

const run = Date.now().toString(36);
const emailOf = (who: string) => `e2e-${run}-${who}@dataembed.local`;

const invitationOf = z.object({ invitation: z.object({ id: z.string() }) });
const membershipsOf = z.object({
  workspaces: z.array(z.object({ id: z.string(), name: z.string(), slug: z.string() })),
});
const sampleOf = z.object({ dataSource: z.object({ sample: z.object({}).loose() }) });

const step = (title: string) => console.log(`\n▸ ${title}`);

/** Invites `person` into the owner's workspace (by slug) and accepts as them. */
const join = async (owner: Person, person: Person, role: "admin" | "member", workspace: string) => {
  const { invitation } = await rpcOk(
    owner,
    "workspace/invite",
    { email: person.email, role },
    invitationOf,
    workspace,
  );
  await rpcOk(person, "workspace/acceptInvitation", { id: invitation.id }, membershipOf);
};

/** An API key made in the browser by `creator`, connected over MCP in `era`. */
const makeKey = async (
  creator: Person,
  role: MemberRole,
  name: string,
  scope: Scope,
  workspace: string,
  era: Era = "modern",
): Promise<KeyAgent> => {
  const made = await rpcOk(creator, "apiKeys/create", { name, scope }, keyTokenOf, workspace);
  return {
    agent: await connectAgent(origin, name, { bearer: made.token }, era),
    id: made.apiKey.id,
    role,
    scope,
    token: made.token,
  };
};

const login = await e2eFetch(`${origin}/auth/login`);
assert.equal(login.status, 200, `No dev server answers at ${origin} (MCP_E2E_ORIGIN).`);

await createScratchDatabase();
const browser = await chromium.launch();
const keys: KeyAgent[] = [];
try {
  step("Sign up an owner, an admin, a member and one more, give them the sample, build the team");
  const owner = await signUp(origin, emailOf("owner"), "Olive Owner");
  const admin = await signUp(origin, emailOf("admin"), "Adam Admin");
  const member = await signUp(origin, emailOf("member"), "Mia Member");
  const spare = await signUp(origin, emailOf("spare"), "Sam Spare");
  // Sign-up made each person's workspace; the owner's is the one they're in.
  const {
    workspaces: [first],
  } = await rpcOk(owner, "workspace/list", {}, membershipsOf);
  assert.ok(first, "sign-up made the owner's workspace");
  const workspace = { id: first.id, name: `E2E ${run}`, slug: first.slug };
  await rpcOk(owner, "workspace/rename", { name: workspace.name }, workspaceOf, workspace.slug);
  await rpcOk(owner, "dataSources/createSample", {}, sampleOf, workspace.slug);
  await join(owner, admin, "admin", workspace.slug);
  for (const person of [member, spare]) {
    await join(owner, person, "member", workspace.slug);
  }
  const created = await rpcOk(
    owner,
    "workspace/create",
    { name: `E2E ${run} (second)` },
    membershipOf,
  );
  const second = created.workspace;

  step("Make the keys");
  const ownerKey = await makeKey(owner, "owner", "K_owner", "admin", workspace.slug);
  keys.push(ownerKey);
  const tooMuch = await rpc(
    member,
    "apiKeys/create",
    { name: "K_member", scope: "admin" },
    workspace.slug,
  );
  assert.equal(tooMuch.status, 403, "a member can't make keys");
  const adminKey = await makeKey(admin, "admin", "K_admin", "admin", workspace.slug);
  const issuerKey = await makeKey(owner, "owner", "K_issuer", "admin", workspace.slug);
  const defaultKey = await makeKey(
    owner,
    "owner",
    "K_default",
    DEFAULT_KEY_SCOPE,
    workspace.slug,
    "legacy",
  );
  const readKey = await makeKey(owner, "owner", "K_read", "read", workspace.slug);
  keys.push(adminKey, issuerKey, defaultKey, readKey);

  step("OAuth: sign in, pick the workspace, consent, mint, disconnect");
  await runOAuthLeg({
    browser,
    member,
    origin,
    owner,
    ownerKey: ownerKey.agent,
    second,
    workspace,
  });

  const leg: McpLeg = {
    admin,
    adminKey,
    defaultKey,
    issuerKey,
    member,
    origin,
    owner,
    ownerKey,
    readKey,
    spare,
    workspace,
  };
  step("MCP: each key lists the tools the registry gives it");
  await checkToolLists(keys);
  const counts = await Promise.all(
    [ownerKey, adminKey, defaultKey, readKey].map(async (key) => {
      const names = await key.agent.toolNames();
      return names.length;
    }),
  );
  assert.deepEqual(counts, [67, 66, 39, 22], "the counts the agents guide states");

  step("MCP: call every tool");
  await runScenario(leg, emailOf("invitee"));

  step("MCP: what keys can't do");
  await runNegatives(leg, [ownerKey.agent, adminKey.agent, defaultKey.agent, readKey.agent]);

  step("MCP: leave and delete the workspace");
  await leaveAndDelete(leg);

  step("Every tool was called");
  const uncalled = AGENT_TOOLS.map((tool) => tool.name).filter((name) => !calledTools.has(name));
  assert.deepEqual(uncalled, [], "tools no e2e agent called");
  console.log(`\n✓ MCP e2e passed: all ${AGENT_TOOLS.length} tools called.`);
} finally {
  await Promise.allSettled(keys.map((key) => key.agent.close()));
  await browser.close();
  await dropScratchDatabase();
}
