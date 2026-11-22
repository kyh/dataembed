import { click, menuItems, settled } from "@/test/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { createRoot } from "react-dom/client";
import { useTable } from "@tanstack/react-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import { dataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { useColumnMenu } from "./use-column-menu";

const NAME = makeAttribute({ label: "Name", slug: "name" });
const COMPANIES = makeObject();

const ignore = () => null;

const QUERY: ViewQuery = {
  filter: { conditions: [], join: "and" },
  search: "",
  sorts: [],
  timeZone: "UTC",
};

const NameColumnMenu = ({
  attribute,
  filterFields,
  mine,
  reset,
}: {
  attribute: Attribute;
  filterFields: readonly FilterField[];
  mine: readonly string[];
  reset: (paths?: readonly string[]) => void;
}) => {
  const table = useTable({
    columns: [{ accessorFn: (row: RecordRow) => row.values[attribute.id], id: attribute.id }],
    data: [],
    features: dataGridFeatures,
  });

  const items = useColumnMenu({
    actions: [],
    attributesById: new Map([[attribute.id, attribute]]),
    customization: { mine, reset },
    filterFields,
    object: COMPANIES,
    onEditField: ignore,
    onFilterAdd: ignore,
    onRunAction: ignore,
    query: QUERY,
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
  filterFields?: readonly FilterField[];
  mine?: readonly string[];
  reset?: (paths?: readonly string[]) => void;
}

const openMenu = async (
  t: TestContext,
  { filterFields = [], mine = [], reset = ignore }: MenuOptions,
) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await settled(() => root.unmount());
    container.remove();
  });
  await settled(() =>
    root.render(
      <NameColumnMenu attribute={NAME} filterFields={filterFields} mine={mine} reset={reset} />,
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
    );
  });

  test("offers Values for a field records group by", async (t) => {
    const items = await openMenu(t, {
      filterFields: [{ id: NAME.id, label: NAME.label, variant: "text" }],
    });

    assert.deepEqual(
      items.map((item) => item.textContent),
      ["Edit field", "Values"],
    );
  });
});
