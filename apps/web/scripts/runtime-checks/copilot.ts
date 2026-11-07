/** AI evidence on a record page, eve on the app's origin, an admin turning the copilot off. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { rpc } from "../mcp-e2e/people";
import { addAiField, setAiValue } from "./fields";
import type { Check } from "./harness";
import { gone, gridRowId, open, ownWorkspace, shown, toast, visit } from "./harness";
import { saveLayout, startCustomizing } from "./layouts";

const OWNER_NAME = "Olive Owner";

export const evidenceAndCopilot: Check = {
  id: 11,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Evidence");
    const { page } = await open(run, run.owner, `/${slug}/settings/objects/companies`);
    await addAiField(page, "Summary");

    await visit(run, page, `/${slug}/objects/companies`);
    const globex = await gridRowId(page, "Globex");
    await visit(run, page, `/${slug}/objects/companies/${globex}`);
    await setAiValue(page, "Summary", "Everything");

    // No model runs here: a value set by hand is the evidence this server can have.
    await startCustomizing(page);
    await page.getByRole("button", { exact: true, name: "Add tab" }).click();
    await page.getByRole("menuitem", { exact: true, name: "AI evidence" }).click();
    await saveLayout(page);
    await page.getByRole("tab", { exact: true, name: "AI evidence" }).click();
    const panel = page.getByRole("tabpanel", { name: "AI evidence" });
    await shown(panel.getByRole("heading", { exact: true, name: "Summary" }));
    await shown(panel.getByText("Everything"));
    await shown(panel.getByText(`Set by ${OWNER_NAME}`));

    const dock = page.locator("[data-side-panel]");
    const toggle = page.getByRole("button", { name: /^(?:Open|Close) Copilot/u });
    const eve = await fetch(`${run.origin}/eve/v1/health`);
    assert.equal(
      eve.status,
      200,
      "eve answers on the app's origin (`next start` needs `start:eve`)",
    );

    const threadId = randomUUID();
    const before = await rpc(run.owner, "agent/token", { threadId }, slug);
    assert.equal(before.status, 404, "with the copilot on, only the unknown thread is refused");

    await visit(run, page, `/${slug}/settings/plugins`);
    await toggle.click();
    await shown(dock);
    await page.getByRole("switch", { exact: true, name: "Turn off Copilot" }).click();
    await shown(toast(page, "Copilot turned off"));
    await gone(dock);
    await gone(toggle);

    const after = await rpc(run.owner, "agent/token", { threadId }, slug);
    assert.equal(after.status, 403, "with the copilot off, agent.token is refused");

    await visit(run, page, `/${slug}/objects/companies/${globex}`);
    await gone(dock);
    await gone(toggle);
    await page.keyboard.press("Meta+J");
    await gone(dock);
  },
  title: "Evidence and the copilot",
};
