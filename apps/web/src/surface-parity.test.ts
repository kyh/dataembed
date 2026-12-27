import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { SurfaceExceptions } from "@repo/contract/surface-parity";
import { callsIn, parityProblems } from "@repo/contract/surface-parity";
import { SKILLS } from "@repo/service/skill/skills";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const PAGE_SOURCES = [
  "apps/web/src",
  "packages/plugin-sdk/src",
  ...readdirSync(path.join(ROOT, "plugins")).map((plugin) => `plugins/${plugin}/src`),
];

const SIGNING_IN = "How a person signs in here. An agent's credential already is signed in.";
const BRIDGE = "A paired computer's own protocol. People and agents use bridges.*.";
const CONNECTING = "The steps of connecting an app, before it holds a credential.";
const CRON = "Housekeeping the platform's cron calls, not something a person does.";
const DEPLOYMENT = "What this deployment is set up with, not a workspace's data.";
const HTTP = "How an endpoint answers a call, not something it can do.";

const WEB: SurfaceExceptions = {
  extras: {
    "authClient.emailOtp.sendVerificationOtp": SIGNING_IN,
    "authClient.emailOtp.verifyEmail": "Proves that the person reads their own inbox.",
    "authClient.oauth2.consent": "Grants an app access. An agent must not widen its own.",
    "authClient.signIn.emailOtp": SIGNING_IN,
    "authClient.signIn.social": SIGNING_IN,
    "authClient.signOut": SIGNING_IN,
    "authClient.updateUser":
      "A person's own name, shown in every workspace they are in. A credential acts in one.",
    "authClient.useSession": SIGNING_IN,
    "service/activity/activity": CRON,
    "service/agent/cron": CRON,
    "service/api-key/api-key-auth": HTTP,
    "service/auth/app-url": DEPLOYMENT,
    "service/auth/auth": "better-auth's own endpoints, and the session a page reads.",
    "service/auth/operators": "Who may open the operators' page. Its data is waitlist.*.",
    "service/auth/send-email": DEPLOYMENT,
    "service/auth/sign-up-gate": DEPLOYMENT,
    "service/automation/automation-hook": "Where another service calls an automation's webhook.",
    "service/bridge/bridge-endpoints": BRIDGE,
    "service/bridge/relay": CRON,
    "service/connected-app/authorization-request": CONNECTING,
    "service/connected-app/discovery": CONNECTING,
    "service/connected-app/workspace-pick": CONNECTING,
    "service/cron": CRON,
    "service/error-status": HTTP,
    "service/mcp/server": "It is /mcp: the agents' own way in, made from the contract.",
    "service/rate-limit": HTTP,
    "service/view-link/view-links":
      "The public page a view link opens. A credential reads the same records with records.list.",
    "service/workspace/resolve-workspace": "Which workspace a person lands in after signing in.",
  },
  gaps: {
    "jobs.get": "Pages read jobs.list again while a job works, which has the same job.",
    "plugins.manifestSchema":
      "An agent writes a manifest from it. A person edits an example or a plugin's own manifest, and sees the components in Settings.",
    "savedQueries.run":
      "The SQL console opens a saved query and runs its text with sql.query. A plugin's section runs it through its binding.",
    "workspaces.describe":
      "One answer that tells an agent what the sidebar, the object pages and Settings show a person.",
  },
};

const OWN_COMPUTER = "An outside agent has files and a shell of its own.";

const COPILOT_TOOLS = {
  bash: OWN_COMPUTER,
  dataembed: "Every dataembed tool, from the registry /mcp serves.",
  edit_file: OWN_COMPUTER,
  fan_out: "An outside agent runs subagents of its own.",
  read_file: OWN_COMPUTER,
  screen_show: "Only the copilot sits beside a page it can point at.",
  web_fetch: "An outside agent reads the web itself.",
  web_search: "An outside agent searches the web itself.",
  write_file: OWN_COMPUTER,
};

const sourcesIn = (dir: string) =>
  readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter(({ name }) => /(?<!\.test)\.tsx?$/u.test(name))
    .map(({ name, parentPath }) => readFileSync(path.join(parentPath, name), "utf-8"));

const agentFiles = (dir: string) =>
  readdirSync(path.join(ROOT, "apps/web/agent", dir)).map((file) => path.basename(file, ".ts"));

test("the web app does what the contract does, or says why not", () => {
  const offered = PAGE_SOURCES.flatMap(sourcesIn).flatMap(callsIn);

  assert.deepEqual(parityProblems(WEB, offered), []);
});

test("the copilot has a tool that an agent over MCP lacks only with a reason", () => {
  assert.deepEqual(
    parityProblems({ extras: COPILOT_TOOLS, gaps: {} }, agentFiles("tools"), []),
    [],
  );
});

test("the copilot has the skills an agent over MCP gets", () => {
  const extras = { workspace: "The workspace's own skills, which /mcp serves too." };

  assert.deepEqual(
    parityProblems(
      { extras, gaps: {} },
      agentFiles("skills"),
      SKILLS.map((skill) => skill.name),
    ),
    [],
  );
});
