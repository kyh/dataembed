/** The command menu (⌘K). */
import assert from "node:assert/strict";

import type { Page } from "playwright";

import type { Check } from "./harness";
import { eventually, gone, open, PHONE, shown, visit } from "./harness";

/** Ample for a heard ⌘K to show the menu, even in `next dev`. */
const SHOWS_MS = 5000;

/** Nothing hears ⌘K until the page has hydrated, so it is pressed again until the menu shows. */
export const openCommandMenu = async (page: Page) => {
  const dialog = page.getByRole("dialog", { name: "Command menu" });
  await eventually(async () => {
    if (!(await dialog.isVisible())) {
      await page.keyboard.press("ControlOrMeta+K");
    }
    await dialog.waitFor({ timeout: SHOWS_MS });
  });
  return dialog;
};

export const commandMenu: Check = {
  id: 3,
  run: async (run) => {
    const { slug } = run.shared;
    const { close, page } = await open(run, run.owner, `/${slug}`);
    const dialog = page.getByRole("dialog", { name: "Command menu" });
    const input = page.getByPlaceholder("Search records, pages and actions…");

    await openCommandMenu(page);
    await shown(input);
    await input.fill("Globex");
    const records = dialog.getByRole("group", { name: "Records" });
    await shown(records.getByRole("option", { name: "Globex Company" }));
    await page.keyboard.press("Enter");
    await page.waitForURL(new RegExp(`/${slug}/objects/companies/`, "u"));
    await shown(page.getByRole("heading", { name: "Globex" }));
    await gone(dialog);

    await page.setViewportSize(PHONE);
    await visit(run, page, `/${slug}`);
    await page.getByRole("button", { exact: true, name: "Search" }).click();
    await shown(input);
    await eventually(async () => {
      const box = await dialog.boundingBox();
      assert.deepEqual(box, { ...PHONE, x: 0, y: 0 }, "the menu is full-screen at 390px");
    });
    await dialog.getByRole("button", { exact: true, name: "Close" }).click();
    await gone(dialog);
    await close();
  },
  title: "Command menu",
};
