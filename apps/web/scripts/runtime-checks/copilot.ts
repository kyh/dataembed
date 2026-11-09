/**
 * AI: where `next dev` runs on the in-memory agent (`AGENT_PLATFORM_FAKE`), a copilot
 * conversation and a fill job; elsewhere the deployment's word that AI is off. Then the copilot
 * turned off.
 */
import type { Locator, Page } from "playwright";

import type { Check, Run } from "./harness";
import { gone, open, ownWorkspace, shown, toast, visit } from "./harness";

const QUESTION = "Which deals close this month?";
/** What the in-memory agent answers (`dev-agent-platform.ts`). */
const ANSWER = `You said: ${QUESTION}`;

/** Whether the server runs AI on the in-memory agent: never a production server. */
const devAgentOn = (run: Run) =>
  run.mode === "development" && process.env.AGENT_PLATFORM_FAKE === "true";

/** A message streams its answer into the thread, which the conversations list then opens again. */
const converse = async (dock: Locator) => {
  const message = dock.getByRole("textbox", { name: "Message the copilot" });
  await message.fill(QUESTION);
  await message.press("Enter");
  await shown(dock.getByText(QUESTION, { exact: true }));
  await shown(dock.getByText(ANSWER, { exact: true }));

  await dock.getByRole("button", { exact: true, name: "New conversation" }).click();
  await gone(dock.getByText(ANSWER, { exact: true }));
  await dock.getByRole("button", { exact: true, name: "Conversations" }).click();
  await dock
    .getByRole("list", { name: "Conversations" })
    .getByText(QUESTION, { exact: true })
    .click();
  await shown(dock.getByText(ANSWER, { exact: true }));
};

/** Fill with AI starts a job: the records page shows it running until it is cancelled. */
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
  await gone(job);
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
