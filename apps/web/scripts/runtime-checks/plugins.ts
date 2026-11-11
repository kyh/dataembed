/** Settings → Plugins, and a plugin's own settings form. */
import assert from "node:assert/strict";

import { pluginSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

import type { Check } from "./harness";
import { eventually, gone, open, reload, shown, toast } from "./harness";

export const pluginsPage: Check = {
  id: 1,
  run: async (run) => {
    const { close, page } = await open(run, run.owner, settingsHref(run.shared.slug, "plugins"));
    const builtIn = page.getByRole("list", { exact: true, name: "Core plugins" });
    const switched = page.getByRole("list", { exact: true, name: "Plugins" });
    await shown(page.getByRole("heading", { name: "Core plugins" }));
    assert.equal(await builtIn.getByRole("listitem").count(), 7, "core plugin cards");
    assert.equal(await builtIn.getByRole("switch").count(), 0, "core plugin cards have no switch");
    assert.equal(await switched.getByRole("listitem").count(), 5, "switched cards");
    assert.equal(await switched.getByRole("switch").count(), 5, "each has a switch");

    const card = switched.getByRole("listitem").filter({ hasText: "Web search" });
    await shown(card.getByText("On by default"));
    await card.getByRole("switch", { name: "Turn off Web search" }).click();
    await shown(toast(page, "Web search turned off"));
    await shown(card.getByText("Off", { exact: true }));
    await gone(card.getByText("On by default"));

    await reload(page);
    await shown(card.getByText("Off", { exact: true }));
    await gone(card.getByText("On by default"));

    await card.getByRole("switch", { name: "Turn on Web search" }).click();
    await shown(toast(page, "Web search turned on"));
    await eventually(async () => {
      assert.ok(await card.getByRole("switch", { name: "Turn off Web search" }).isEnabled());
    });
    await close();
  },
  title: "Plugins page",
};

export const workspaceInstructions: Check = {
  id: 2,
  run: async (run) => {
    const path = pluginSettingsHref(run.shared.slug, "copilot-instructions");
    const text = `Call companies by their legal name (${Date.now().toString(36)}).`;
    const owner = await open(run, run.owner, path);
    const box = owner.page.getByLabel("Workspace instructions");
    await box.fill(text);
    await owner.page.getByRole("button", { exact: true, name: "Save" }).click();
    await shown(toast(owner.page, "Settings saved"));
    await reload(owner.page);
    assert.equal(await box.inputValue(), text, "the text persists");
    await owner.close();

    const member = await open(run, run.member, path);
    const memberBox = member.page.getByLabel("Workspace instructions");
    await shown(memberBox);
    assert.equal(await memberBox.inputValue(), text, "the member reads the same text");
    assert.equal(await memberBox.isEditable(), false, "the member's form is read-only");
    assert.equal(
      await member.page.getByRole("button", { exact: true, name: "Save" }).count(),
      0,
      "the member has no Save",
    );
    await member.close();
  },
  title: "Workspace instructions",
};
