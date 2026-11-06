/** The command menu (⌘K). */
import assert from "node:assert/strict";

import { rpc } from "../mcp-e2e/people";
import type { Check } from "./harness";
import { eventually, gone, open, PHONE, shown, visit } from "./harness";

export const commandMenu: Check = {
  id: 3,
  run: async (run) => {
    const { slug } = run.shared;
    const secret = await rpc(
      run.owner,
      "plugins/setSecrets",
      { pluginId: "web-search", secrets: { exaApiKey: "runtime-check-dummy" } },
      slug,
    );
    assert.equal(secret.status, 200, "the dummy Exa key is stored");

    const { close, page } = await open(run, run.owner, `/${slug}`);
    const dialog = page.getByRole("dialog", { name: "Command menu" });
    const input = page.getByPlaceholder("Search records, pages and actions…");

    await page.keyboard.press("Meta+K");
    await shown(input);
    await input.fill("Globex");
    const records = dialog.getByRole("group", { name: "Records" });
    await shown(records.getByRole("option", { name: "Globex Company" }));
    await page.keyboard.press("Enter");
    await page.waitForURL(new RegExp(`/${slug}/objects/companies/`, "u"));
    await shown(page.getByRole("heading", { name: "Globex" }));
    await gone(dialog);

    await page.keyboard.press("Meta+K");
    await shown(input);
    await input.fill("Search the web");
    await dialog
      .getByRole("group", { name: "Actions" })
      .getByRole("option", { name: "Search the web" })
      .click();
    const form = page.getByRole("dialog", { name: "Search the web" });
    await shown(form.getByRole("textbox").first());
    await form.getByRole("button", { exact: true, name: "Cancel" }).click();
    await gone(form);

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
