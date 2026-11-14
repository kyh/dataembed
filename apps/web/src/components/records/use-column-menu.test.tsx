import { click, menuItems, settled } from "@/testing/client-render";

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
import { columnPath } from "@repo/contract/crm/view-layer";
import { dataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { useColumnMenu } from "./use-column-menu";

const NAME = makeAttribute({ label: "Name", slug: "name" });
const COMPANIES = makeObject();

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
    columns: [{ accessorFn: (row: RecordRow) => row.values[attribute.id], id: attribute.id }],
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
  mine?: readonly string[];
  reset?: (paths?: readonly string[]) => void;
}

/** Renders the menu in the document (it portals there); the text of its items. */
const openMenu = async (t: TestContext, { mine = [], reset = ignore }: MenuOptions) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await settled(() => root.unmount());
    container.remove();
  });
  await settled(() => root.render(<NameColumnMenu attribute={NAME} mine={mine} reset={reset} />));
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
});
