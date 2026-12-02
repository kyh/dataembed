import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import type { BundledPluginSummary, PluginStatus } from "@repo/contract/plugin/plugin-schema";
import type { View } from "@repo/contract/view/view-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeField, makeObject } from "@repo/plugin-sdk/testing";
import { click, menuItems, settled, settledUntil, typeInto } from "@repo/ui/test/client-render";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import { WorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";
import { createQueryClient } from "#/orpc/query-client.ts";
import { server } from "#/test/msw.ts";

import { ViewSwitcher } from "./view-switcher.tsx";

const workspace = "acme-k3x9q0";

const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal", slug: "deals" });

const FIELDS = [makeField({ slug: "name" }), makeField({ slug: "stage", type: "select" })];

const ADMIN: WorkspaceSummary = {
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role: "admin", slug: "acme" },
};

const viewOf = (type: string, typeState: View["typeState"]) =>
  ({
    config: emptyViewConfig(),
    id: "v1",
    mine: [],
    name: "Pipeline",
    objectId: DEALS.id,
    position: 0,
    type,
    typeState,
  }) satisfies View;

const pluginOf = (id: string, status: PluginStatus) =>
  ({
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
  }) satisfies BundledPluginSummary;

const READ: BundledPluginSummary[] = [
  pluginOf("core-views", { byDefault: true, state: "enabled" }),
  pluginOf("kanban", { state: "disabled" }),
];

const ON: BundledPluginSummary[] = [
  pluginOf("core-views", { byDefault: true, state: "enabled" }),
  pluginOf("kanban", { byDefault: true, state: "enabled" }),
];

const ignore = () => null;

const Switcher = ({
  active,
  onSelect,
  plugins,
  views,
}: {
  active: View;
  onSelect: (id: string) => void;
  plugins: BundledPluginSummary[];
  views: View[];
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);

  return (
    <ViewSwitcher
      active={active}
      fields={FIELDS}
      config={active.config}
      flush={async () => await Promise.resolve("saved")}
      object={DEALS}
      onRenamingChange={setRenamingId}
      onSelect={onSelect}
      plugins={plugins}
      renamingId={renamingId}
      views={views}
    />
  );
};

const mountSwitcher = async (
  t: TestContext,
  plugins: BundledPluginSummary[],
  active: View,
  views: View[] = [active],
  onSelect: (id: string) => void = ignore,
) => {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    mutations: { gcTime: Number.POSITIVE_INFINITY, retry: false },
  });
  queryClient.setQueryData(orpc.workspaces.get.queryKey({ input: { workspace } }), ADMIN);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.onTestFinished(async () => {
    await settled(() => {
      root.unmount();
    });
    container.remove();
    queryClient.clear();
  });
  await settled(() => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <WorkspaceSlug value={workspace}>
          <PluginHostContext value={fakeHost({ orpc, slug: workspace })}>
            <Switcher active={active} onSelect={onSelect} plugins={plugins} views={views} />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    );
  });

  return container;
};

const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === name || candidate.getAttribute("aria-label") === name,
  );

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
    server.use(
      http.post("*/api/orpc/*", () =>
        HttpResponse.json({ json: { activityIds: ["e1"], ok: true } }),
      ),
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
    server.use(http.post("*/api/orpc/*", async () => await save.promise));
    const container = await mountSwitcher(t, READ, viewOf("table", "available"));
    const tabName = () => container.querySelector('[role="tab"]')?.textContent;
    await openMenu(button(container, "Pipeline view options"));
    await click(menuItems().find((item) => item.textContent === "Rename"));
    const input = container.querySelector('input[aria-label="View name"]');
    assert.ok(input instanceof HTMLInputElement, "the name input");
    await settled(() => {
      typeInto(input, "Forecast");
    });
    await settled(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
    });
    assert.equal(tabName(), "Forecast");

    await settled(() => {
      save.resolve(
        Response.json(
          { json: { code: "FORBIDDEN", defined: false, message: "Only admins rename a view." } },
          { status: 403 },
        ),
      );
    });
    await settledUntil(() => tabName() === "Pipeline");
  });

  test("a view changing type shows the type it's becoming, and offers no other meanwhile", async (t) => {
    server.use(
      http.post("*/api/orpc/*", async () => await Promise.withResolvers<Response>().promise),
    );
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
