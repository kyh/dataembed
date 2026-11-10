import { click, menuItems, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useTable } from "@tanstack/react-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { columnPath } from "@repo/contract/crm/view-layer";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { MemberRole, WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { dataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";
import { WorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { createQueryClient } from "@/orpc/query-client";

import { useColumnMenu } from "./use-column-menu";

const workspace = "acme-k3x9q0";

const NAME: Attribute = {
  columnName: "name",
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  hasDefault: false,
  id: "a1",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  label: "Name",
  objectId: "o1",
  position: 0,
  slug: "name",
  sortable: true,
  sourceType: "text",
  type: "text",
  writable: { create: true, update: true },
};

const COMPANIES: CrmObject = {
  approxRows: 3,
  color: null,
  dataSourceId: "d1",
  description: null,
  icon: "building",
  id: "o1",
  isHidden: false,
  labelAttributeId: "a1",
  labelPlural: "Companies",
  labelSingular: "Company",
  missing: false,
  position: 0,
  primaryKey: ["id"],
  slug: "companies",
  sourceSchema: "public",
  sourceTable: "companies",
  writeAccess: { delete: { allowed: true }, insert: { allowed: true }, update: { allowed: true } },
};

const summaryAs = (role: MemberRole): WorkspaceSummary => ({
  dataSourceCount: 1,
  objectCount: 1,
  optionalPluginsOn: 0,
  ownDataSourceCount: 0,
  workspace: { id: "w1", name: "Acme", role, slug: "acme" },
});

const ignore = () => null;

/** The column's header menu, open, with the viewer's own view parts `mine`. */
const NameColumnMenu = ({
  attribute,
  mine,
  reset,
}: {
  attribute: Attribute;
  mine: readonly string[];
  reset: (paths?: readonly string[]) => void;
}) => {
  const table = useTable({
    columns: [{ accessorFn: (row: RecordRow) => row.values.a1, id: attribute.id }],
    data: [],
    features: dataGridFeatures,
  });
  const items = useColumnMenu({
    actions: [],
    attributesById: new Map([[attribute.id, attribute]]),
    customization: { mine, reset },
    object: COMPANIES,
    onEditField: ignore,
    onRunAction: ignore,
  });
  const column = table.getColumn(attribute.id);
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>{attribute.label}</DropdownMenuTrigger>
      <DropdownMenuContent>{column ? items(column) : null}</DropdownMenuContent>
    </DropdownMenu>
  );
};

interface MenuOptions {
  attribute?: Attribute;
  mine?: readonly string[];
  reset?: (paths?: readonly string[]) => void;
  role?: MemberRole;
}

/** Renders the menu in the document (it portals there); the text of its items. */
const openMenu = async (
  t: TestContext,
  { attribute = NAME, mine = [], reset = ignore, role = "member" }: MenuOptions,
) => {
  const queryClient = createQueryClient();
  queryClient.setQueryData(orpc.workspace.get.queryKey({ input: { workspace } }), summaryAs(role));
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
            <NameColumnMenu attribute={attribute} mine={mine} reset={reset} />
          </PluginHostContext>
        </WorkspaceSlug>
      </QueryClientProvider>,
    ),
  );
  return menuItems();
};

describe("an attribute column's menu", () => {
  test("offers Reset column while the column's settings are the viewer's own, and resets only it", async (t) => {
    const resets: (readonly string[] | undefined)[] = [];
    const items = await openMenu(t, {
      mine: [columnPath(NAME.id), "sorts"],
      reset: (paths) => {
        resets.push(paths);
      },
    });
    const resetColumn = items.find((item) => item.textContent === "Reset column");
    assert.ok(resetColumn instanceof HTMLElement, "Reset column is offered");
    await click(resetColumn);
    assert.deepEqual(resets, [[columnPath(NAME.id)]]);
  });

  test("has no Reset column while the column is everyone's", async (t) => {
    const items = await openMenu(t, { mine: ["sorts", columnPath("a2")] });
    assert.deepEqual(
      items.map((item) => item.textContent),
      ["Edit field"],
      "a member may not delete the field either",
    );
  });

  test("an admin is offered Delete field only for a field whose column is gone", async (t) => {
    const live = await openMenu(t, { role: "admin" });
    assert.ok(
      !live.some((item) => item.textContent === "Delete field"),
      "a sync would add it back",
    );
    const gone = await openMenu(t, { attribute: { ...NAME, drift: "missing" }, role: "admin" });
    assert.ok(gone.some((item) => item.textContent === "Delete field"));
  });
});
