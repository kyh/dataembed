import { click, menuItems, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";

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

const ignore = () => null;

/** The switcher for an admin, in the document (its menus portal there). */
const mountSwitcher = async (t: TestContext, plugins: BundledPluginInfo[], active: View) => {
  const queryClient = createQueryClient();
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
            <ViewSwitcher
              active={active}
              attributes={ATTRIBUTES}
              config={active.config}
              customization={{ mine: [], reset: ignore }}
              flush={() => Promise.resolve("saved")}
              object={DEALS}
              onRenamingChange={ignore}
              onSelect={ignore}
              plugins={plugins}
              renamingId={null}
              views={[active]}
            />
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
});
