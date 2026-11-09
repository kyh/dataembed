/**
 * Workspace plugins: one an agent builds over MCP, its author's alone until an admin saves it for
 * everyone, undone from the activity log; and a frame panel, sandboxed, reaching the app only
 * through its bridge.
 */
import assert from "node:assert/strict";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { Page } from "playwright";
import { z } from "zod";

import { callOk, connectAgent } from "../mcp-e2e/agents";
import { rpcOk } from "../mcp-e2e/people";
import { keyTokenOf } from "../mcp-e2e/shapes";
import type { Check } from "./harness";
import {
  absent,
  eventually,
  gone,
  open,
  ownWorkspace,
  reload,
  settled,
  shown,
  takeExpected,
  toast,
} from "./harness";

const GLOBEX_ID = "10000000-0000-4000-8000-000000000002";

/** A plugin of one home section, `title`, showing `body`. */
const homePlugin = (id: string, title: string, body: JsonObject): JsonObject => ({
  description: `${title}, on the home page.`,
  icon: "chart-line",
  id,
  name: title,
  panels: [
    { body, default: { order: 0 }, icon: "chart-line", id: "main", slot: "home.main", title },
  ],
});

const section = (page: Page, title: string) =>
  page.getByRole("main").getByRole("region", { exact: true, name: title });

const pluginOf = z.object({ plugin: z.object({ audience: z.string() }) });

/** What the browser logs as it reads a plugin that is gone. */
const PLUGIN_GONE = /api\/orpc\/plugins\/get: .*404/u;

export const workspacePlugins: Check = {
  id: 25,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Workspace plugins");
    const title = "Deals to chase";
    const pluginId = "ws-deals-to-chase";
    const { token } = await rpcOk(
      run.owner,
      "apiKeys/create",
      { name: "Plugin builder", scope: "write" },
      keyTokenOf,
      slug,
    );
    const agent = await connectAgent(run.origin, "plugin builder", { bearer: token }, "legacy");
    try {
      const made = pluginOf.parse(
        await callOk(agent, "plugins_create", {
          manifest: homePlugin(pluginId, title, {
            kind: "spec",
            spec: { root: { text: "Chase the proposals first", type: "heading" } },
          }),
        }),
      );
      assert.equal(made.plugin.audience, "me", "the agent's plugin is its person's own");
    } finally {
      await agent.close();
    }

    const owner = await open(run, run.owner, `/${slug}`);
    await shown(section(owner.page, title).getByText("Chase the proposals first"));
    const member = await open(run, run.member, `/${slug}`);
    await shown(section(member.page, "Objects"));
    await absent(section(member.page, title));

    await owner.page.goto(`/${slug}/settings/plugins/${pluginId}`);
    await settled(owner.page);
    await owner.page.getByRole("button", { exact: true, name: "Save for everyone" }).click();
    await owner.page
      .getByRole("alertdialog")
      .getByRole("button", { exact: true, name: "Save for everyone" })
      .click();
    const saved = toast(owner.page, `${title} saved for everyone`);
    await shown(saved);
    await reload(member.page);
    await shown(section(member.page, title));

    await saved.getByRole("button", { exact: true, name: "Undo" }).click();
    await shown(toast(owner.page, "Undone"));
    await settled(owner.page);
    await reload(member.page);
    await gone(section(member.page, title));

    await owner.page.goto(`/${slug}`);
    await settled(owner.page);
    await shown(section(owner.page, title));
    const built = section(owner.page, "Recent activity")
      .getByRole("listitem")
      .filter({ hasText: `changed, for themselves, the ${title} plugin` })
      .last();
    assert.equal(takeExpected(run, PLUGIN_GONE), 0, "nothing read the plugin as gone yet");
    await built.getByRole("button", { exact: true, name: "Undo" }).click();
    await gone(section(owner.page, title));
    await settled(owner.page);
    // The undo reads the layout and the plugin again at once, and the plugin, gone, may answer 404
    // before the layout drops its section.
    const notFound = takeExpected(run, PLUGIN_GONE);
    assert.ok(notFound <= 1, `one read of the undone plugin at most, not ${notFound}`);
    await reload(owner.page);
    await absent(section(owner.page, title));
  },
  title: "A workspace plugin built over MCP",
};

/** What the frame shows of what it tried, by the id of the element it writes it in. */
const FRAME_HTML = `<p><span id="fetch">fetch pending</span> · <span id="parent">parent pending</span> · <span id="records">records pending</span></p>
<button id="open" type="button">Open Globex</button>
<button id="leave" type="button">Leave</button>
<script>
const show = (id, text) => { document.getElementById(id).textContent = text; };
fetch("https://example.com/").then(() => show("fetch", "fetch answered"), () => show("fetch", "fetch refused"));
try { show("parent", window.parent.document ? "parent reached" : "parent empty"); } catch { show("parent", "parent refused"); }
window.dataembed.call("records.list", { object: "companies", search: "Globex", limit: 1 }).then(
  (page) => show("records", "records: " + page.rows.map((row) => row.id).join(", ")),
  (error) => show("records", "records refused: " + error.code),
);
const openGlobex = () => window.dataembed.openRecord("companies", "${GLOBEX_ID}");
openGlobex();
document.getElementById("open").addEventListener("click", openGlobex);
document.getElementById("leave").addEventListener("click", () => { location.href = "about:blank"; });
</script>`;

/** What the browser logs as the frame's policy refuses its fetch. */
const CSP_REFUSAL = /Content Security Policy/u;

export const pluginFrame: Check = {
  id: 26,
  run: async (run) => {
    const { slug } = run.shared;
    const title = "Frame check";
    const pluginId = "ws-frame-check";
    await rpcOk(
      run.owner,
      "plugins/create",
      {
        manifest: homePlugin(pluginId, title, {
          calls: ["records.list"],
          html: FRAME_HTML,
          kind: "frame",
        }),
      },
      z.unknown(),
      slug,
    );
    try {
      const { close, page } = await open(run, run.owner, `/${slug}`);
      const frame = page.frameLocator(`iframe[title="${title}"]`);
      await shown(frame.getByText(`records: ${GLOBEX_ID}`));
      await shown(frame.getByText("fetch refused"));
      await shown(frame.getByText("parent refused"));
      const peek = page.getByRole("dialog");
      await absent(peek);

      await frame.getByRole("button", { exact: true, name: "Open Globex" }).click();
      await shown(peek.getByRole("heading", { name: "Globex" }));
      await peek.getByRole("link", { exact: true, name: "Globex pilot" }).click();
      const crumbs = peek.getByRole("navigation", { name: "Peeked records" });
      await shown(crumbs.getByRole("button", { exact: true, name: "Back" }));
      await shown(peek.getByRole("heading", { name: "Globex pilot" }));
      await page.keyboard.press("Escape");
      await shown(peek.getByRole("heading", { name: "Globex" }));
      await gone(crumbs);
      await page.keyboard.press("Escape");
      await gone(peek);

      await frame.getByRole("button", { exact: true, name: "Leave" }).click();
      await shown(
        section(page, title).getByText(`${title} stopped: it tried to load another page.`),
      );
      await eventually(() => {
        assert.ok(takeExpected(run, CSP_REFUSAL) > 0, "the frame's policy refuses its fetch");
        return Promise.resolve();
      });
      // Not left to settle: Playwright can lose track of the page's network once a child frame
      // that navigated is removed, and never call it idle.
      await close();
    } finally {
      await rpcOk(run.owner, "plugins/delete", { pluginId }, z.unknown(), slug);
    }
  },
  title: "A plugin's frame",
};
