import assert from "node:assert/strict";

import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { MOCK_MODEL_REPLY } from "@repo/service/agent/availability";
import type { Locator, Page } from "playwright";

import { api } from "../mcp-e2e/people";
import type { Check, Run } from "./harness";
import { eventually, gone, open, ownWorkspace, shown, toast, visit } from "./harness";

const QUESTION = "Which deals close this month?";
const FOLLOW_UP = "And next month?";
const answerTo = (message: string) => `${MOCK_MODEL_REPLY}${message}`;

const mockModelOn = (run: Run) =>
  run.mode === "development" && process.env.AGENT_MOCK_MODEL === "true";

const converse = async (dock: Locator) => {
  const message = dock.getByRole("textbox", { name: "Message the copilot" });

  for (const text of [QUESTION, FOLLOW_UP]) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await message.fill(text);
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await message.press("Enter");
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await shown(dock.getByText(text, { exact: true }));
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await shown(dock.getByText(answerTo(text), { exact: true }));
  }

  await dock.getByRole("button", { exact: true, name: "New thread" }).click();
  await gone(dock.getByText(answerTo(QUESTION), { exact: true }));
  await dock.getByRole("button", { exact: true, name: "Threads" }).click();
  await dock.getByRole("list", { name: "Threads" }).getByText(QUESTION, { exact: true }).click();
  await shown(dock.getByText(answerTo(FOLLOW_UP), { exact: true }));
};

const COMMANDS = ["$ echo $((6 * 7)) > answer.txt", "$ cat answer.txt"];

const sandboxKeepsFiles = async (dock: Locator) => {
  await dock.getByRole("button", { exact: true, name: "New thread" }).click();
  const message = dock.getByRole("textbox", { name: "Message the copilot" });
  const answers = dock.getByText(new RegExp(`^${MOCK_MODEL_REPLY}`, "u"));

  for (const [index, command] of COMMANDS.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await message.fill(command);
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await message.press("Enter");
    // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
    await shown(answers.nth(index));
  }

  await shown(answers.filter({ hasText: "42" }));
};

const PARTS = 40;
const FAN_OUT_TIMEOUT_MS = 120_000;

const fansOut = async (dock: Locator) => {
  await dock.getByRole("button", { exact: true, name: "New thread" }).click();
  const message = dock.getByRole("textbox", { name: "Message the copilot" });
  const asked = `fan out ${PARTS}`;
  await message.fill(asked);
  await message.press("Enter");
  const answers = dock.getByText(new RegExp(`^${MOCK_MODEL_REPLY}`, "u"));
  await shown(answers.filter({ hasText: `Your part: ${PARTS}` }), FAN_OUT_TIMEOUT_MS);
  await dock.getByRole("button", { exact: true, name: "New thread" }).click();
  await dock.getByRole("button", { exact: true, name: "Threads" }).click();
  await dock.getByRole("list", { name: "Threads" }).getByText(asked, { exact: true }).click();
  await shown(answers.filter({ hasText: `Your part: ${PARTS}` }));
  assert.equal(await answers.count(), 1, "a part's own answers stay out of the thread");
};

const fillJob = async (run: Run, page: Page, slug: string) => {
  await visit(run, page, `/${slug}/objects/companies`);
  await page.getByRole("columnheader", { name: /^Domain/u }).click();
  await page.getByRole("menuitem", { exact: true, name: "Fill with AI" }).click();
  const dialog = page.getByRole("dialog", { name: "Fill with AI" });
  await dialog.getByLabel("What should AI write in Domain?").fill("The company's website");
  await dialog.getByRole("checkbox", { name: "Only the companies where it is empty" }).click();
  await dialog.getByRole("button", { exact: true, name: "Fill with AI" }).click();
  await shown(toast(page, /^Filling Domain for \d+ companies\.$/u));
  await shown(page.getByRole("button", { name: "Fill Domain · Done" }));
  const { jobs } = await api(run.owner).jobs.list({ object: "companies", workspace: slug });
  assert.deepEqual(
    jobs.map(({ status, title }) => [title, status]),
    [["Fill Domain", "done"]],
    "Ending its turn ended the job",
  );
};

export const ai: Check = {
  id: 11,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Copilot");
    const plugins = settingsHref(slug, "plugins");
    const { page } = await open(run, run.owner, plugins);
    const dock = page.locator("[data-beside]");
    const toggle = page.getByRole("button", { name: /^(?:Open|Close) Copilot/u });

    await toggle.click();
    await shown(dock);
    await eventually(async () => {
      const answer = await page.request.get(page.url());
      const html = await answer.text();
      assert.ok(html.includes("data-beside"), "the server renders the copilot docked");
    });

    if (mockModelOn(run)) {
      await converse(dock);
      await sandboxKeepsFiles(dock);
      await fansOut(dock);
      await fillJob(run, page, slug);
      await visit(run, page, plugins);
    } else {
      await shown(
        dock.getByRole("status").filter({ hasText: "AI isn't available on this deployment yet" }),
      );
    }

    await page.getByRole("switch", { exact: true, name: "Turn off Copilot" }).click();
    await shown(toast(page, "Copilot turned off"));
    await gone(dock);
    await gone(toggle);

    await visit(run, page, `/${slug}/objects/companies`);
    await gone(dock);
    await gone(toggle);
    await page.keyboard.press("ControlOrMeta+J");
    await gone(dock);
  },
  title: "AI: the copilot and a job",
};
