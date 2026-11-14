"use client";

import { createElement } from "react";
import type { ComponentType } from "react";
import type { CellContext } from "@tanstack/react-table";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { CANCEL } from "@repo/datagrid/lib/data-grid-edit";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { FieldCellProps } from "@repo/plugin-sdk/contributions/field-type-app";

import { useRecordsGrid } from "./records-context";

/**
 * A field type's own cell in the records grid (`binding.Cell`), adapted from the grid's cell: the
 * row's value, the field context, and, while the grid has this cell editing, its edit session. A
 * commit writes like any cell edit.
 */
export const GridFieldCell = ({
  attribute,
  Cell,
  cell: context,
}: {
  attribute: Attribute;
  Cell: ComponentType<FieldCellProps>;
  cell: CellContext<DataGridFeatures, RecordRow>;
}) => {
  const { fieldContext } = useRecordsGrid();
  const { cell, row } = context;

  return createElement(Cell, {
    attribute,
    context: fieldContext,
    editing:
      cell.getCanEdit() && cell.getEditSession()
        ? {
            cancel: () => {
              cell.endEdit(CANCEL);
            },
            commit: (value) => {
              cell.endEdit({ kind: "pick", value });
            },
          }
        : null,
    recordId: row.id,
    value: context.getValue<JsonValue | undefined>() ?? null,
  });
};
