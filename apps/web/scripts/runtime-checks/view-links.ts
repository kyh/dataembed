import assert from "node:assert/strict";

import type { Page } from "playwright";

import type { Check, Run } from "./harness";
import { DESKTOP, gone, open, ownWorkspace, shown, toast } from "./harness";

const PASSWORD = "correct horse battery";

const openViewMenu = (page: Page) =>
  page
    .getByRole("button", { name: /view options$/u })
    .first()
    .click();

const asStranger = async (run: Run, steps: (visitor: Page) => Promise<void>) => {
  const stranger = await run.browser.newContext({ baseURL: run.origin });

  try {
    const visitor = await stranger.newPage();
    await visitor.setViewportSize(DESKTOP);
    await steps(visitor);
  } finally {
    await stranger.close();
  }
};

export const publicViewLink: Check = {
  id: 33,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Links", run.member);
    const { page } = await open(run, run.member, `/${slug}/objects/deals`);

    await openViewMenu(page);
    await page.getByRole("menuitem", { name: "Publish link" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Deals for partners");
    await dialog.getByLabel("Password").fill(PASSWORD);
    await dialog.getByRole("button", { name: "Publish" }).click();
    const link = dialog.getByLabel("Public link");
    await shown(link);
    const url = await link.inputValue();
    assert.match(url, /\/share\/[\w-]+$/u);
    await dialog.getByRole("button", { name: "Done" }).click();

    await asStranger(run, async (visitor) => {
      await visitor.goto(new URL(url).pathname);
      await shown(visitor.getByRole("heading", { name: "Deals for partners" }));
      await visitor.getByLabel("Password").fill("not the password");
      await visitor.getByRole("button", { exact: true, name: "Open" }).click();
      await shown(visitor.getByText("That password isn't right."));
      await visitor.getByLabel("Password").fill(PASSWORD);
      await visitor.getByRole("button", { exact: true, name: "Open" }).click();
      await shown(visitor.getByRole("table"));
      const robots = await visitor.locator('meta[name="robots"]').getAttribute("content");
      assert.match(robots ?? "", /noindex/u);
      const html = await visitor.content();
      assert.ok(!html.includes(slug), "the page names no workspace");

      await openViewMenu(page);
      await page.getByRole("menuitem", { name: "Public links" }).click();
      await page.getByRole("button", { name: "Revoke Deals for partners" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
      await shown(toast(page, "“Deals for partners” revoked"));

      await visitor.reload();
      await shown(visitor.getByRole("heading", { name: "This link isn't available" }));
      await gone(visitor.getByRole("table"));
    });
  },
  title: "Public view links: publish, open signed out with a password, revoke",
};
