/**
 * The copilot leg, in the browser. The dev server runs eve's deterministic mock model
 * (`EVE_MOCK_AUTHORED_MODELS=1`), which calls the tool a message names, with the `field: "value"`
 * pairs the message gives as its input (and several tools at once after "Call tools in parallel:").
 * So the person's message scripts the call, and what is checked is the app's side: which tools the
 * copilot has, which calls wait for the person, what the approval card shows, and what happens
 * once it is approved.
 */
import assert from "node:assert/strict";

import {
  isWorkspaceSlug,
  settingsHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import type { Browser, Locator, Page } from "playwright";
import { z } from "zod";

import type { Agent } from "./agents";
import { callOk } from "./agents";
import { browserFor } from "./browser";
import type { Person } from "./people";
import { rpcOk } from "./people";
import { scratchConnection } from "./scratch-database";
import { membersOf, workspaceOf } from "./shapes";

const workspacesOf = z.object({ workspaces: z.array(z.object({ id: z.string() })) });

const TURN_TIMEOUT_MS = 90_000;
const MASK = "••••••";

export interface CopilotLeg {
  admin: Person;
  browser: Browser;
  member: Person;
  ownerKey: Agent;
  /** Removed by the admin's copilot. */
  target: Person;
  workspace: { id: string; name: string; slug: string };
}

/** A page of the app with the copilot panel open and ready for a message. */
const openCopilot = async (browser: Browser, person: Person, path: string) => {
  const context = await browserFor(browser, person);
  const page = await context.newPage();
  await page.goto(path);
  // A new context has no stored dock state, so the dock starts closed. click() waits until the
  // toggle is enabled, which it is once the page hydrated.
  await page.getByRole("button", { name: "Open copilot" }).click();
  const composer = page.getByPlaceholder("Ask about your workspace…");
  await composer.waitFor({ timeout: TURN_TIMEOUT_MS });
  return { close: () => context.close(), composer, page };
};

const approvals = (page: Page) => page.getByRole("region", { name: "Approval required" });

/** Sends a message; `lines` become one message, the first line first. */
const ask = async (composer: Locator, ...lines: string[]) => {
  await composer.fill(lines.join("\n"));
  await composer.press("Enter");
};

/** Waits for the reply text the mock model ends a turn with. */
const replied = (page: Page, pattern: RegExp) =>
  page.getByText(pattern).last().waitFor({ timeout: TURN_TIMEOUT_MS });

/** The approval card that appeared most recently, once it is there. */
const pendingApproval = async (page: Page) => {
  const card = approvals(page).last();
  await card.waitFor({ timeout: TURN_TIMEOUT_MS });
  return card;
};

const quoted = (field: string, value: string | number) => `${field}: "${value}"`;

/** A member's copilot: no admin tools, and reads run without asking. */
const memberCopilot = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.member,
    workspacePath(leg.workspace.slug),
  );
  try {
    await ask(composer, `Call workspace_rename with ${quoted("name", "Hijacked")}`);
    await replied(page, /Bootstrap reply/u);
    assert.equal(await approvals(page).count(), 0, "nothing to approve: the tool isn't there");
    const summary = workspaceOf.parse(await callOk(leg.ownerKey, "workspace_get"));
    assert.equal(summary.workspace.name, leg.workspace.name, "the workspace keeps its name");

    await ask(composer, "Who's on the team? workspace_members");
    await replied(page, /Used workspace_members/u);
    assert.equal(await approvals(page).count(), 0, "a read runs without asking");
    await page.getByText(leg.admin.email).first().waitFor();
  } finally {
    await close();
  }
};

/** An admin's copilot: open-world reads ask, secrets are masked, a removal is approved. */
const adminCopilot = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.admin,
    workspacePath(leg.workspace.slug),
  );
  const connection = scratchConnection();
  const details = [
    quoted("host", connection.host),
    quoted("database", connection.database),
    quoted("username", connection.username),
    quoted("sslMode", connection.sslMode),
  ];
  try {
    await ask(
      composer,
      "Call tools in parallel: data_sources_test_connection, workspace_members",
      [...details, quoted("password", connection.password)].join(" "),
    );
    const test = await pendingApproval(page);
    await test.getByText(/^Test connection details/u).waitFor();
    const testCard = (await test.textContent()) ?? "";
    assert.ok(testCard.includes(MASK), "the password shows as dots");
    await test.getByRole("button", { name: "Approve" }).click();
    await replied(page, /Used (?:data_sources_test_connection|workspace_members)/u);

    const typedPassword = "copilot-e2e-password";
    await ask(
      composer,
      `Please data_sources_create ${[quoted("name", "Copilot source"), ...details, quoted("password", typedPassword)].join(" ")}`,
    );
    const create = await pendingApproval(page);
    await create.getByText("Connect a data source: Copilot source").waitFor();
    const card = (await create.textContent()) ?? "";
    assert.ok(card.includes(MASK), "the card masks the password");
    assert.ok(!card.includes(typedPassword), "and never shows it");
    await create.getByRole("button", { name: "Deny" }).click();
    await replied(page, /Used data_sources_create|failed|denied/iu);

    await ask(composer, `workspace_remove_member ${quoted("email", leg.target.email)}`);
    const removal = await pendingApproval(page);
    await removal.getByText(`Remove a member: ${leg.target.email}`).waitFor();
    assert.equal(await removal.getAttribute("data-tone"), "destructive", "a removal is red");
    await removal.getByRole("button", { name: "Approve" }).click();
    await replied(page, /Used workspace_remove_member/u);
    const { members } = membersOf.parse(await callOk(leg.ownerKey, "workspace_members"));
    assert.ok(!members.some((member) => member.email === leg.target.email), "removed");
  } finally {
    await close();
  }
};

/**
 * A member's copilot leaves the workspace: once approved, the tab opens the app's entry, which
 * lands in the member's own workspace.
 */
const leaveFromCopilot = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.member,
    settingsHref(leg.workspace.slug, "members"),
  );
  try {
    await ask(composer, "I'm done here: workspace_leave");
    const leave = await pendingApproval(page);
    await leave.getByText("Leave the workspace").waitFor();
    await leave.getByRole("button", { name: "Approve" }).click();
    await page.waitForURL(
      (url) => {
        const [, first = ""] = url.pathname.split("/");
        return isWorkspaceSlug(first) && first !== leg.workspace.slug;
      },
      { timeout: TURN_TIMEOUT_MS },
    );
    const { workspaces } = await rpcOk(leg.member, "workspace/list", {}, workspacesOf);
    assert.ok(
      !workspaces.some((workspace) => workspace.id === leg.workspace.id),
      "the member is no longer in the workspace",
    );
  } finally {
    await close();
  }
};

export const runCopilotLeg = async (leg: CopilotLeg) => {
  console.log("  a member's copilot: no rename, reads without asking");
  await memberCopilot(leg);
  console.log("  an admin's copilot: asks before reaching out, masks secrets, removes a member");
  await adminCopilot(leg);
  console.log("  a member's copilot leaves the workspace");
  await leaveFromCopilot(leg);
};
