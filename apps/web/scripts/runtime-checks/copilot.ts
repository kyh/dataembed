/**
 * AI: where `next dev` runs on the in-memory agent (`AGENT_PLATFORM_FAKE`), a copilot
 * conversation and a fill job; elsewhere the deployment's word that AI is off. Then the copilot
 * turned off.
 */
import assert from "node:assert/strict";

import { jobSchema } from "@repo/contract/job/job-schema";
import { DEV_AGENT_REPLY } from "@repo/service/agent/dev-agent-platform";
import type { Locator, Page } from "playwright";
import { z } from "zod";

import { rpcOk } from "../mcp-e2e/people";
import type { Check, Run } from "./harness";
import { gone, open, ownWorkspace, shown, toast, visit } from "./harness";

const QUESTION = "Which deals close this month?";
const FOLLOW_UP = "And next month?";
const answerTo = (message: string) => `${DEV_AGENT_REPLY}${message}`;

const jobsOf = z.object({ jobs: z.array(jobSchema) });

/** Whether the server runs AI on the in-memory agent: never a production server. */
const devAgentOn = (run: Run) =>
  run.mode === "development" && process.env.AGENT_PLATFORM_FAKE === "true";

/**
 * Each message streams its answer into the thread: the first's may come with the history the
 * thread opens with, the second's only live. The conversations list then opens the thread again.
 */
const converse = async (dock: Locator) => {
  const message = dock.getByRole("textbox", { name: "Message the copilot" });
  for (const text of [QUESTION, FOLLOW_UP]) {
    await message.fill(text);
    await message.press("Enter");
    await shown(dock.getByText(text, { exact: true }));
    await shown(dock.getByText(answerTo(text), { exact: true }));
  }

  await dock.getByRole("button", { exact: true, name: "New conversation" }).click();
  await gone(dock.getByText(answerTo(QUESTION), { exact: true }));
  await dock.getByRole("button", { exact: true, name: "Conversations" }).click();
  await dock
    .getByRole("list", { name: "Conversations" })
    .getByText(QUESTION, { exact: true })
    .click();
  await shown(dock.getByText(answerTo(FOLLOW_UP), { exact: true }));
};

/**
 * Fill with AI starts a job, which the in-memory agent works on until it is cancelled: the records
 * page shows it running, then stopping, until it ends as cancelled.
 */
const fillJob = async (run: Run, page: Page, slug: string) => {
  await visit(run, page, `/${slug}/objects/companies`);
  await page.getByRole("columnheader", { name: /^Domain/u }).click();
  await page.getByRole("menuitem", { exact: true, name: "Fill with AI" }).click();
  const dialog = page.getByRole("dialog", { name: "Fill with AI" });
  await dialog.getByLabel("What should AI write in Domain?").fill("The company's website");
  await dialog.getByRole("checkbox", { name: "Only the companies where it is empty" }).click();
  await dialog.getByRole("button", { exact: true, name: "Fill with AI" }).click();
  await shown(toast(page, /^Filling Domain for \d+ companies\.$/u));
  const job = page.getByRole("button", { name: /^Fill Domain · 0\/\d+$/u });
  await job.click();
  await page.getByRole("button", { exact: true, name: "Cancel" }).click();
  await shown(page.getByText("Stopping", { exact: true }));
  await gone(job);
  const { jobs } = await rpcOk(run.owner, "jobs/list", { object: "companies" }, jobsOf, slug);
  assert.deepEqual(
    jobs.map(({ status, title }) => [title, status]),
    [["Fill Domain", "cancelled"]],
    "Cancel ended the job",
  );
};

export const ai: Check = {
  id: 11,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Copilot");
    const plugins = `/${slug}/settings/plugins`;
    const { page } = await open(run, run.owner, plugins);
    const dock = page.locator("[data-side-panel]");
    const toggle = page.getByRole("button", { name: /^(?:Open|Close) Copilot/u });

    await toggle.click();
    await shown(dock);
    if (devAgentOn(run)) {
      await converse(dock);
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
    await page.keyboard.press("Meta+J");
    await gone(dock);
  },
  title: "AI: the copilot and a job",
};
