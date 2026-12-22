"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { CANCEL } from "@repo/datagrid/lib/data-grid-edit";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { FieldCellProps } from "@repo/plugin-sdk/contributions/field-type-app";
import type { CellContext } from "@tanstack/react-table";
import { createElement } from "react";
import type { ComponentType } from "react";

import { useRecordsGrid } from "./records-grid-context.tsx";

/**
 * A field type's own cell in the records grid (`binding.Cell`), adapted from the grid's cell: the
 * row's value, the field context, and, while the grid has this cell editing, its edit session. A
 * commit writes like any cell edit.
 */
export const GridFieldCell = ({
  field,
  Cell,
  cell: context,
}: {
  field: Field;
  Cell: ComponentType<FieldCellProps>;
  cell: CellContext<DataGridFeatures, DataRecord>;
}) => {
  const { fieldContext } = useRecordsGrid();
  const { cell, row } = context;

  return createElement(Cell, {
    field,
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
