import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";

import type { Field } from "@repo/contract/field/field-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import { dataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { makeField, makeObject } from "@repo/plugin-sdk/testing";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { click, menuItems, settled } from "@repo/ui/test/client-render";
import { useTable } from "@tanstack/react-table";
import { createRoot } from "react-dom/client";

import { useColumnMenu } from "./use-column-menu";

const NAME = makeField({ label: "Name", slug: "name" });
const COMPANIES = makeObject();

const ignore = () => null;

const NameColumnMenu = ({
  field,
  mine,
  reset,
}: {
  field: Field;
  mine: readonly string[];
  reset: (paths?: readonly string[]) => void;
}) => {
  const table = useTable({
    columns: [{ accessorFn: (row: CrmRecord) => row.values[field.id], id: field.id }],
    data: [],
    features: dataGridFeatures,
  });

  const items = useColumnMenu({
    actions: [],
    fieldsById: new Map([[field.id, field]]),
    customization: { mine, reset },
    object: COMPANIES,
    onEditField: ignore,
    onRunAction: ignore,
  });

  const column = table.getColumn(field.id);

  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>{field.label}</DropdownMenuTrigger>
      <DropdownMenuContent>{column ? items(column) : null}</DropdownMenuContent>
    </DropdownMenu>
  );
};

interface MenuOptions {
  mine?: readonly string[];
  reset?: (paths?: readonly string[]) => void;
}

const openMenu = async (t: TestContext, { mine = [], reset = ignore }: MenuOptions) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await settled(() => root.unmount());
    container.remove();
  });
  await settled(() => root.render(<NameColumnMenu field={NAME} mine={mine} reset={reset} />));

  return menuItems();
};

describe("a field column's menu", () => {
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
});
