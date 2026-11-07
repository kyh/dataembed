/** AI evidence on a record page, eve on the app's origin, the copilot turned off and out of reach. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { Page } from "playwright";
import { z } from "zod";

import { rpc } from "../mcp-e2e/people";
import { addAiField, setAiValue } from "./fields";
import type { Check } from "./harness";
import { absent, gone, gridRowId, open, ownWorkspace, shown, toast, visit } from "./harness";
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

const STATE_CALL = "**/api/orpc/plugins/get";

const answerOf = z.looseObject({ json: z.looseObject({}) });

/** Answers `call` as the server does, with `changes` over what its answer's `field` holds. */
const answerWith = (page: Page, call: string, field: string, changes: JsonObject) =>
  page.route(call, async (route) => {
    const response = await route.fetch();
    const answer = answerOf.parse(await response.json());
    const stored = z.looseObject({}).parse(answer.json[field]);
    await route.fulfill({
      json: { ...answer, json: { ...answer.json, [field]: { ...stored, ...changes } } },
      response,
    });
  });

/**
 * The suite needs eve up, so these answers stand in for a stopped one: the plugin reads as the
 * server reads it then, and the workspace has a model, as nothing here may spend on one.
 */
export const copilotWhileEveIsDown: Check = {
  id: 25,
  run: async (run) => {
    const { close, page } = await open(run, run.owner, `/${run.shared.slug}/objects/companies`);
    await answerWith(page, "**/api/orpc/ai/getSettings", "settings", { ready: true });
    await answerWith(page, STATE_CALL, "plugin", {
      state: "unavailable",
      stateMessage: COPILOT_UNREACHABLE_MESSAGE,
    });
    await page.getByRole("button", { name: /^Open Copilot/u }).click();

    const notice = page.getByRole("alert").filter({ hasText: COPILOT_UNREACHABLE_MESSAGE });
    const suggestions = page.getByRole("list", { exact: true, name: "Suggestions" });
    await shown(notice);
    await absent(suggestions);

    await page.unroute(STATE_CALL);
    await shown(suggestions);
    await gone(notice);
    await close();
  },
  title: "The copilot while eve is down",
};
