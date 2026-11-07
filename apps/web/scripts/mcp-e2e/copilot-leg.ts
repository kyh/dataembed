/**
 * The copilot leg, in the browser. The dev server runs eve's deterministic mock model
 * (`EVE_MOCK_AUTHORED_MODELS=1`), which calls the tool a message names, with the `field: "value"`
 * pairs the message gives as its input (and several tools at once after "Call tools in parallel:").
 * So the person's message scripts the call, and what is checked is the app's side: which tools the
 * copilot has, which calls wait for the person, what the approval card shows, and what happens
 * once it is approved.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import { recordHref } from "@repo/contract/record/record-schema";
import {
  isWorkspaceSlug,
  objectHref,
  settingsHref,
  workspacePath,
} from "@repo/contract/workspace/workspace-paths";
import type { Browser, Locator, Page } from "playwright";
import { z } from "zod";

import type { Agent } from "./agents";
import { callOk } from "./agents";
import { browserFor } from "./browser";
import type { Person } from "./people";
import { rpc, rpcOk } from "./people";
import { STAND_IN_MODEL_ID } from "./stand-in-model";
import { listedViewsOf, membersOf, workspaceOf } from "./shapes";

const workspacesOf = z.object({ workspaces: z.array(z.object({ id: z.string() })) });
const recordIdsOf = z.object({ records: z.array(z.object({ id: z.string() })) });

const TURN_TIMEOUT_MS = 90_000;
/** How long a dropped prompt's card may outlast the Stop button: `turn.cancelled` comes after. */
const CARD_GONE_MS = 5000;
const MASK = "••••••";
const COPILOT_OFF = /The copilot is turned off in this workspace/u;
/** A conversation's next message or answer, and none of its other routes. */
const SESSION_POST = "**/eve/v1/session/*";

/** The sales template's object with a board, that board, and its columns in order. */
const DEALS = "deals";
const PIPELINE = "Pipeline";
const PIPELINE_COLUMNS = ["Lead", "Qualified", "Proposal", "Won", "Lost", "No Stage"];
/** The end of a column's accessible name ("Won, 1 card"). */
const COLUMN_COUNT = /, \d+ cards?$/u;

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
  // A new context has no stored side-panel state, so the panel starts closed. click() waits until
  // the header's toggle is enabled, which it is once the page hydrated and the shell layout names
  // the panel's occupant (the copilot).
  await page.getByRole("button", { exact: true, name: "Open Copilot" }).click();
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

/** A card's rows, label to value. */
const cardRows = async (card: Locator) => {
  const labels = await card.getByRole("term").allTextContents();
  const values = await card.getByRole("definition").allTextContents();
  return Object.fromEntries(labels.map((label, index) => [label, values[index]]));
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

/** On a record page, a member's copilot reads the page's layout without asking. */
const layoutFromCopilot = async (leg: CopilotLeg) => {
  const {
    records: [deal],
  } = recordIdsOf.parse(await callOk(leg.ownerKey, "records_list", { limit: 1, object: DEALS }));
  assert.ok(deal, "the template made sample deals");
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.member,
    recordHref(leg.workspace.slug, DEALS, deal.id),
  );
  try {
    await ask(
      composer,
      `Call layouts_get with ${quoted("surface", "record")} ${quoted("object", DEALS)}`,
    );
    await replied(page, /Used layouts_get/u);
    assert.equal(await approvals(page).count(), 0, "a read runs without asking");
  } finally {
    await close();
  }
};

const boardColumns = (page: Page) => page.getByRole("list", { name: COLUMN_COUNT });

/** Waits for the board, then checks its columns and their order. */
const boardShows = async (page: Page) => {
  await boardColumns(page).last().waitFor({ timeout: TURN_TIMEOUT_MS });
  const names = await boardColumns(page).evaluateAll((lists) =>
    lists.map((list) => list.getAttribute("aria-label") ?? ""),
  );
  assert.deepEqual(
    names.map((name) => name.replace(COLUMN_COUNT, "")),
    PIPELINE_COLUMNS,
    "the board's columns",
  );
};

/** An approved `views_update` changes the view's type on the open page, without a reload. */
const boardFromCopilot = async (leg: CopilotLeg) => {
  const { views } = listedViewsOf.parse(
    await callOk(leg.ownerKey, "objects_get", { object: DEALS }),
  );
  const pipeline = views.find((view) => view.name === PIPELINE);
  assert.ok(pipeline, "the template made the Pipeline board");
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.admin,
    `${objectHref(leg.workspace.slug, DEALS)}?view=${pipeline.id}`,
  );
  const switchTo = async (type: string) => {
    await ask(
      composer,
      `Please views_update ${[quoted("object", DEALS), quoted("view", PIPELINE), quoted("type", type)].join(" ")}`,
    );
    const update = await pendingApproval(page);
    await update.getByText(/^Update a view/u).waitFor();
    assert.deepEqual(await cardRows(update), { Object: DEALS, Type: type, View: PIPELINE });
    await update.getByRole("button", { name: "Approve" }).click();
    await replied(page, /Used views_update/u);
  };
  try {
    await boardShows(page);
    await switchTo("table");
    await page.getByRole("grid").waitFor({ timeout: TURN_TIMEOUT_MS });
    assert.equal(await boardColumns(page).count(), 0, "the grid took the board's place");
    // The mock gives every call of a tool the same id, and a thread reads an id it has seen as
    // answered: the same tool twice in one thread never runs.
    await page.getByRole("button", { exact: true, name: "New conversation" }).click();
    await switchTo("kanban/board");
    await boardShows(page);
    assert.equal(await page.getByRole("grid").count(), 0, "and the board took it back");
  } finally {
    await close();
  }
};

/** An admin's copilot: open-world calls ask, secrets are masked, a removal is approved. */
const adminCopilot = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.admin,
    workspacePath(leg.workspace.slug),
  );
  try {
    // The stand-in model fills only top-level fields: the workspace database is tested by name.
    await ask(
      composer,
      "Call tools in parallel: data_sources_test, workspace_members",
      quoted("dataSource", "Workspace database"),
    );
    const test = await pendingApproval(page);
    await test.getByText(/^Test a data source/u).waitFor();
    await test.getByRole("button", { name: "Approve" }).click();
    await replied(page, /Used (?:data_sources_test|workspace_members)/u);

    const typedKey = "sk-ant-copilot-e2e-typed";
    await ask(
      composer,
      `Please ai_set_api_key ${[quoted("provider", "anthropic"), quoted("model", STAND_IN_MODEL_ID), quoted("apiKey", typedKey)].join(" ")}`,
    );
    const setKey = await pendingApproval(page);
    await setKey.getByText(/^Set the AI provider key/u).waitFor();
    const card = (await setKey.textContent()) ?? "";
    assert.ok(card.includes(MASK), "the card masks the key");
    assert.ok(!card.includes(typedKey), "and never shows it");
    assert.deepEqual(
      await cardRows(setKey),
      { "API key": MASK, Model: STAND_IN_MODEL_ID, Provider: "anthropic" },
      "a row per field, the key's masked",
    );
    await setKey.getByRole("button", { name: "Deny" }).click();
    await replied(page, /Used ai_set_api_key|failed|denied/iu);

    // Given no field to fill, the mock samples the tool's schema: an update of no values.
    await ask(composer, "Please records_update");
    const update = await pendingApproval(page);
    await update.getByText(/^Update a record/u).waitFor();
    const { Values, ...named } = await cardRows(update);
    assert.equal(Values, "(none)", "an update of nothing says so");
    assert.deepEqual(Object.keys(named), ["Object", "Record ID"], "and what it would touch");
    // The mock answers every denial alike, so only their number says this one's reply came.
    const denials = page.getByText(/tool failed/u);
    const denied = await denials.count();
    await update.getByRole("button", { name: "Deny" }).click();
    await denials.nth(denied).waitFor({ timeout: TURN_TIMEOUT_MS });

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
 * A session at its output-token limit (`agent/agent.ts`). The mock's reply repeats the message and
 * counts four characters a token, so one long message spends it all. A first message is capped,
 * so this one follows another, and it is one word: a reply of that many overflows the markdown
 * renderer's stack. Stopped, the prompt comes back with the next message, and the same id: no
 * token was spent. A message typed at that prompt waits for the answer, and eve joins it to any
 * message after it, so an answer that is a message would match no option: both buttons have to
 * answer past it, and none leaves a message behind. Approved, the waiting message gets its reply.
 * Stopped from the composer as it meets the limit, a turn takes the prompt with it, with nothing
 * in the stream to settle it: the card goes. A stop that lands once the turn parked cancels
 * nothing, and the prompt stays, so a card still up has to answer.
 * Each message waits for the turn before it to end: sent into a running turn it steers that one,
 * and only a new turn meets the limit. The replies are matched whole, or the list holding an
 * earlier reply and this message would match.
 */
const limitFromCopilot = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.admin,
    workspacePath(leg.workspace.slug),
  );
  const turnOver = () =>
    page
      .getByRole("button", { exact: true, name: "Stop" })
      .waitFor({ state: "detached", timeout: TURN_TIMEOUT_MS });
  const limitPrompt = async () => {
    const card = await pendingApproval(page);
    await card.getByText("Session limit reached").waitFor();
    await card.getByText(/hit the output-token limit/u).waitFor();
    assert.equal(await card.getAttribute("data-tone"), "default", "going on is no danger");
    assert.deepEqual(await card.getByRole("button").allTextContents(), ["Stop", "Approve"]);
    return card;
  };
  const typeAtPrompt = async (message: string) => {
    await ask(composer, message);
    await page
      .getByRole("button", { exact: true, name: "Stop" })
      .nth(1)
      .waitFor({ state: "detached", timeout: TURN_TIMEOUT_MS });
  };
  const stopFromComposer = async () => {
    const stop = page
      .locator("form")
      .filter({ has: composer })
      .getByRole("button", { exact: true, name: "Stop" });
    // Without waiting for the button to settle: the turn meets the limit within moments.
    await stop.click({ force: true });
    await stop.waitFor({ state: "detached", timeout: TURN_TIMEOUT_MS });
    try {
      await approvals(page).waitFor({ state: "detached", timeout: CARD_GONE_MS });
    } catch {
      await approvals(page).getByRole("button", { name: "Stop" }).click();
      await approvals(page).waitFor({ state: "detached", timeout: TURN_TIMEOUT_MS });
    }
  };
  try {
    await ask(composer, "Hello");
    await replied(page, /^Bootstrap reply.*Hello$/u);
    await ask(composer, "w".repeat(800_100));
    await replied(page, /^Bootstrap reply.*www$/u);
    await turnOver();

    await ask(composer, "Stopped at once");
    await stopFromComposer();
    await turnOver();

    await ask(composer, "Still there?");
    const first = await limitPrompt();
    await first.getByRole("button", { name: "Stop" }).click();
    await approvals(page).waitFor({ state: "detached", timeout: TURN_TIMEOUT_MS });
    await turnOver();

    await ask(composer, "Once more");
    const second = await limitPrompt();
    await typeAtPrompt("Why did you stop?");
    await second.getByRole("button", { name: "Stop" }).click();
    await approvals(page).waitFor({ state: "detached", timeout: TURN_TIMEOUT_MS });
    await turnOver();

    await ask(composer, "Third time");
    const third = await limitPrompt();
    await typeAtPrompt("Please go on");
    await third.getByRole("button", { name: "Approve" }).click();
    await replied(page, /^Bootstrap reply.*Please go on$/u);
    assert.equal(await approvals(page).count(), 0, "the fresh budget ends the prompt");
    assert.equal(await page.getByText(/^(?:continue|stop)$/u).count(), 0, "no answer is a message");
    await turnOver();

    await ask(composer, "And after");
    await replied(page, /^Bootstrap reply.*And after$/u);
    assert.equal(await approvals(page).count(), 0, "and the conversation goes on");
  } finally {
    await close();
  }
};

/**
 * With the copilot plugin off, no conversation starts or continues: `agent.token` is refused
 * (before it even looks for the thread). Turned back on, the rest of the leg runs as before.
 */
const copilotOff = async (leg: CopilotLeg) => {
  await callOk(leg.ownerKey, "plugins_set_enabled", { enabled: false, pluginId: "copilot" });
  try {
    const answer = await rpc(
      leg.member,
      "agent/token",
      { threadId: randomUUID() },
      leg.workspace.slug,
    );
    assert.equal(answer.status, 403, `agent/token: ${JSON.stringify(answer.body)}`);
    assert.match(JSON.stringify(answer.body), COPILOT_OFF);
  } finally {
    await callOk(leg.ownerKey, "plugins_set_enabled", { enabled: true, pluginId: "copilot" });
  }
};

/**
 * A turn parked on an approval makes no step, so turning the copilot off doesn't end it: the
 * answer is refused until the copilot is back on, and then the same card carries the turn on.
 */
const parkedThroughOff = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.admin,
    workspacePath(leg.workspace.slug),
  );
  const parked = `${leg.workspace.name} (parked)`;
  const nameNow = async () =>
    workspaceOf.parse(await callOk(leg.ownerKey, "workspace_get")).workspace.name;
  try {
    await ask(composer, `Call workspace_rename with ${quoted("name", parked)}`);
    const card = await pendingApproval(page);
    await callOk(leg.ownerKey, "plugins_set_enabled", { enabled: false, pluginId: "copilot" });
    try {
      await card.getByRole("button", { name: "Approve" }).click();
      await page.getByRole("alert").filter({ hasText: COPILOT_OFF }).waitFor();
      assert.equal(await nameNow(), leg.workspace.name, "the answer was refused");
    } finally {
      await callOk(leg.ownerKey, "plugins_set_enabled", { enabled: true, pluginId: "copilot" });
    }
    await page.reload();
    const stillParked = await pendingApproval(page);
    await stillParked.getByRole("button", { name: "Approve" }).click();
    await replied(page, /Used workspace_rename/u);
    assert.equal(await nameNow(), parked, "the turn carried on");
  } finally {
    await callOk(leg.ownerKey, "workspace_rename", { name: leg.workspace.name });
    await close();
  }
};

/** A message eve never got is offered again, and Try again sends it once eve answers. */
const undeliveredMessage = async (leg: CopilotLeg) => {
  const { close, composer, page } = await openCopilot(
    leg.browser,
    leg.member,
    workspacePath(leg.workspace.slug),
  );
  try {
    await ask(composer, "Hello");
    await replied(page, /Bootstrap reply/u);
    await page.route(SESSION_POST, (route) =>
      route.fulfill({ body: "Internal Server Error", status: 500 }),
    );
    await ask(composer, "Who's on the team? workspace_members");
    const retry = page
      .getByRole("alert")
      .filter({ hasText: COPILOT_UNREACHABLE_MESSAGE })
      .getByRole("button", { name: "Try again" });
    await retry.waitFor({ timeout: TURN_TIMEOUT_MS });
    await page.unroute(SESSION_POST);
    await retry.click();
    await replied(page, /Used workspace_members/u);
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
  console.log("  a member's copilot reads a record page's layout");
  await layoutFromCopilot(leg);
  console.log("  a copilot switches the Pipeline board to a table and back");
  await boardFromCopilot(leg);
  console.log("  an admin's copilot: asks before reaching out, masks secrets, removes a member");
  await adminCopilot(leg);
  console.log("  a copilot at its session limit: stopped, asked again, approved");
  await limitFromCopilot(leg);
  console.log("  the copilot turned off: no token");
  await copilotOff(leg);
  console.log("  the copilot turned off: a turn parked on an approval waits for it");
  await parkedThroughOff(leg);
  console.log("  a message eve never got is sent again");
  await undeliveredMessage(leg);
  console.log("  a member's copilot leaves the workspace");
  await leaveFromCopilot(leg);
};
