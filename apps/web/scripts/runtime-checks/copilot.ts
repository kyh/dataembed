// Real threads only where `next dev` runs the agent on its mock model (`AGENT_MOCK_MODEL`).
import assert from "node:assert/strict";

import { jobSchema } from "@repo/contract/job/job-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { MOCK_MODEL_REPLY } from "@repo/service/agent/availability";
import type { Locator, Page } from "playwright";
import { z } from "zod";

import { rpcOk } from "../mcp-e2e/people";
import type { Check, Run } from "./harness";
import { eventually, gone, open, ownWorkspace, shown, toast, visit } from "./harness";

const QUESTION = "Which deals close this month?";
const FOLLOW_UP = "And next month?";
const answerTo = (message: string) => `${MOCK_MODEL_REPLY}${message}`;

const jobsOf = z.object({ jobs: z.array(jobSchema) });

/** Whether the server runs AI on the mock model: never a production server. */
const mockModelOn = (run: Run) =>
  run.mode === "development" && process.env.AGENT_MOCK_MODEL === "true";

/** The first answer may come with the history the thread opens with; the second only live. */
const converse = async (dock: Locator) => {
  const message = dock.getByRole("textbox", { name: "Message the copilot" });
  for (const text of [QUESTION, FOLLOW_UP]) {
    await message.fill(text);
    await message.press("Enter");
    await shown(dock.getByText(text, { exact: true }));
    await shown(dock.getByText(answerTo(text), { exact: true }));
  }

  await dock.getByRole("button", { exact: true, name: "New thread" }).click();
  await gone(dock.getByText(answerTo(QUESTION), { exact: true }));
  await dock.getByRole("button", { exact: true, name: "Threads" }).click();
  await dock.getByRole("list", { name: "Threads" }).getByText(QUESTION, { exact: true }).click();
  await shown(dock.getByText(answerTo(FOLLOW_UP), { exact: true }));
};

const COMMANDS = ["$ echo $((6 * 7)) > answer.txt", "$ cat answer.txt"];

/** A `$ ` message runs in the thread's sandbox, which keeps its files from one turn to the next. */
const sandboxKeepsFiles = async (dock: Locator) => {
  await dock.getByRole("button", { exact: true, name: "New thread" }).click();
  const message = dock.getByRole("textbox", { name: "Message the copilot" });
  const answers = dock.getByText(new RegExp(`^${MOCK_MODEL_REPLY}`, "u"));
  for (const [index, command] of COMMANDS.entries()) {
    await message.fill(command);
    await message.press("Enter");
    await shown(answers.nth(index));
  }
  await shown(answers.filter({ hasText: "42" }));
};

const PARTS = 40;
/** Two waves of eve sessions on `next dev`: a busy CI runner takes well past the usual wait. */
const FAN_OUT_TIMEOUT_MS = 120_000;

/** `fan out <n>` runs n copies at once; their own turns stay out of the thread's history. */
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

/** The mock model answers a job's task and ends its turn, which ends the job. */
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
  const { jobs } = await rpcOk(run.owner, "jobs/list", { object: "companies" }, jobsOf, slug);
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
    const dock = page.locator("[data-side-panel]");
    const toggle = page.getByRole("button", { name: /^(?:Open|Close) Copilot/u });

    await toggle.click();
    await shown(dock);
    // Its cookie is written a moment after the click; from then on the server renders it docked.
    await eventually(async () => {
      const answer = await page.request.get(page.url());
      const html = await answer.text();
      assert.ok(html.includes("data-side-panel"), "the server renders the copilot docked");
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
