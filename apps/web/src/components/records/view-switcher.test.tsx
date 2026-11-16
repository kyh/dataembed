import { click, menuItems, settled, settledUntil, typeInto } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { View } from "@repo/contract/crm/view-schema";
import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import type { BundledPluginInfo, PluginStatus } from "@repo/contract/plugin/plugin-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeAttribute, makeObject } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { ViewSwitcher } from "./view-switcher";

const workspace = "acme-k3x9q0";

const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal", slug: "deals" });
/** A select field, so a board applies to Deals. */
const ATTRIBUTES = [
  makeAttribute({ slug: "name" }),
  makeAttribute({ slug: "stage", type: "select" }),
];

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: "acme" },
};

const viewOf = (type: string, typeState: View["typeState"]): View => ({
  config: emptyViewConfig(),
  id: "v1",
  mine: [],
  name: "Pipeline",
  objectId: DEALS.id,
  position: 0,
  type,
  typeState,
});

const pluginOf = (id: string, status: PluginStatus): BundledPluginInfo => ({
  actions: [],
  category: "views",
  contributions: [],
  description: "",
  icon: "table",
  id,
  name: id,
  origin: "bundled",
  settings: { schema: {}, values: {} },
  status,
  tier: id === "core-views" ? "core" : "default",
});

const READ: BundledPluginInfo[] = [
  pluginOf("core-views", { byDefault: true, state: "enabled" }),
  pluginOf("kanban", { state: "disabled" }),
];

const ON: BundledPluginInfo[] = [
  pluginOf("core-views", { byDefault: true, state: "enabled" }),
  pluginOf("kanban", { byDefault: true, state: "enabled" }),
];

const ignore = () => null;

/** The switcher as the page holds it: which view is being renamed is the page's to keep. */
const Switcher = ({
  active,
  onSelect,
  plugins,
  views,
}: {
  active: View;
  onSelect: (id: string) => void;
  plugins: BundledPluginInfo[];
  views: View[];
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  return (
    <ViewSwitcher
      active={active}
      attributes={ATTRIBUTES}
      config={active.config}
      flush={() => Promise.resolve("saved")}
      object={DEALS}
      onRenamingChange={setRenamingId}
      onSelect={onSelect}
      plugins={plugins}
      renamingId={renamingId}
      views={views}
    />
  );
};

/** The switcher for an admin, in the document (its menus portal there). */
const mountSwitcher = async (
  t: TestContext,
  plugins: BundledPluginInfo[],
  active: View,
  views: View[] = [active],
  onSelect: (id: string) => void = ignore,
) => {
  const queryClient = createQueryClient();
  // No garbage-collection timer is left to keep the test process alive.
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), ADMIN);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await settled(() => root.unmount());
    container.remove();
    queryClient.clear();
  });
  await settled(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceSlug value={workspace}>
          <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
            <Switcher active={active} onSelect={onSelect} plugins={plugins} views={views} />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    ),
  );
  return container;
};

const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === name || candidate.getAttribute("aria-label") === name,
  );

/** Opens the menu `trigger` opens; the text of each item open in the document. */
const openMenu = async (trigger: Element | undefined) => {
  await click(trigger);
  return menuItems().map((item) => item.textContent);
};

describe("the view switcher", () => {
  test("offers no view type until the plugin catalog is read", async (t) => {
    const container = await mountSwitcher(t, [], viewOf("table", "available"));
    assert.equal(button(container, "New view")?.textContent, undefined);
    const items = await openMenu(button(container, "Pipeline view options"));
    assert.ok(items.includes("Duplicate"), "the menu is open");
    assert.ok(!items.includes("Change to"));
  });

  test("once read, an off plugin's type is offered to turn on", async (t) => {
    const container = await mountSwitcher(t, READ, viewOf("table", "available"));
    const items = await openMenu(button(container, "New view"));
    assert.ok(items.includes("Board — turned offTurn on"), items.join(", "));
  });

  test("once read, an off plugin's type is never offered to switch to", async (t) => {
    const container = await mountSwitcher(t, READ, viewOf("table", "available"));
    await openMenu(button(container, "Pipeline view options"));
    const items = await openMenu(menuItems().find((item) => item.textContent === "Change to"));
    assert.ok(items.includes("Chart"), items.join(", "));
    assert.ok(!items.includes("Board"));
  });

  test("a view whose plugin is off isn't offered to copy", async (t) => {
    const container = await mountSwitcher(t, READ, viewOf("kanban/board", "plugin_off"));
    const items = await openMenu(button(container, "Pipeline view options"));
    assert.ok(items.includes("Rename"), "the menu is open");
    assert.ok(!items.includes("Duplicate"));
  });

  test("a tab selects its view, and arrows on a drag handle stay on it", async (t) => {
    const selected: string[] = [];
    const pipeline = viewOf("table", "available");
    const mine = { ...pipeline, id: "v2", name: "Mine", position: 1 };
    const container = await mountSwitcher(t, READ, pipeline, [pipeline, mine], (id) => {
      selected.push(id);
    });
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    assert.deepEqual(
      tabs.map((tab) => tab.getAttribute("aria-selected")),
      ["true", "false"],
    );
    await click(tabs[1]);
    assert.deepEqual(selected, ["v2"]);

    const handle = button(container, "Reorder Pipeline");
    assert.ok(handle);
    await settled(() => {
      handle.focus();
      handle.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
    });
    assert.equal(document.activeElement, handle);
  });

  test("moving a view offers Undo of the move", async (t) => {
    t.mock.method(globalThis, "fetch", () =>
      Promise.resolve(Response.json({ json: { activityIds: ["e1"], ok: true } })),
    );
    const pipeline = viewOf("table", "available");
    const mine = { ...pipeline, id: "v2", name: "Mine", position: 1 };
    const container = await mountSwitcher(t, READ, pipeline, [pipeline, mine]);
    await openMenu(button(container, "Pipeline view options"));
    await click(menuItems().find((item) => item.textContent === "Move right"));
    await settledUntil(() =>
      toast.getHistory().some((shown) => "title" in shown && shown.title === "Views reordered"),
    );
  });

  test("a rename shows the new name while it saves, and the stored one if it's refused", async (t) => {
    const save = Promise.withResolvers<Response>();
    t.mock.method(globalThis, "fetch", () => save.promise);
    const container = await mountSwitcher(t, READ, viewOf("table", "available"));
    const tabName = () => container.querySelector('[role="tab"]')?.textContent;
    await openMenu(button(container, "Pipeline view options"));
    await click(menuItems().find((item) => item.textContent === "Rename"));
    const input = container.querySelector('input[aria-label="View name"]');
    assert.ok(input instanceof HTMLInputElement, "the name input");
    await settled(() => typeInto(input, "Forecast"));
    await settled(() =>
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" })),
    );
    assert.equal(tabName(), "Forecast");

    await settled(() =>
      save.resolve(
        Response.json(
          { json: { code: "FORBIDDEN", defined: false, message: "Only admins rename a view." } },
          { status: 403 },
        ),
      ),
    );
    await settledUntil(() => tabName() === "Pipeline");
  });

  test("a view changing type shows the type it's becoming, and offers no other meanwhile", async (t) => {
    t.mock.method(globalThis, "fetch", () => Promise.withResolvers<Response>().promise);
    const container = await mountSwitcher(t, ON, viewOf("kanban/board", "available"));
    const tabIcon = () => container.querySelector('[role="tab"] svg')?.getAttribute("class");
    const board = tabIcon();
    await openMenu(button(container, "Pipeline view options"));
    await openMenu(menuItems().find((item) => item.textContent === "Change to"));
    await click(menuItems().find((item) => item.textContent === "Table"));
    await settledUntil(() => tabIcon() !== board);

    await openMenu(button(container, "Pipeline view options"));
    await openMenu(menuItems().find((item) => item.textContent === "Change to"));
    const boardAgain = menuItems().find((item) => item.textContent === "Board");
    assert.equal(boardAgain?.getAttribute("aria-disabled"), "true");
    assert.equal(
      menuItems().find((item) => item.textContent === "Table"),
      undefined,
    );
  });
});
