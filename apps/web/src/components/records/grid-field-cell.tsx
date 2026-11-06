"use client";

import { createElement, useMemo } from "react";
import type { ComponentType } from "react";
import type { CellContext } from "@tanstack/react-table";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { referenceLabelOf } from "@repo/contract/record/record-schema";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type {
  FieldCellProps,
  FieldValueContext,
} from "@repo/plugin-sdk/contributions/field-type-app";

import { useRecordsGrid } from "./records-context";

/**
 * A field type's own cell in the records grid (`binding.Cell`), adapted from the grid's cell: the
 * row's value and status, the field context, and, for a type that edits in place, the grid's edit
 * state. A commit writes like any cell edit; a label it names (a newly linked record) shows at once.
 */
export const GridFieldCell = ({
  attribute,
  Cell,
  cell: context,
  editable,
}: {
  attribute: Attribute;
  Cell: ComponentType<FieldCellProps>;
  cell: CellContext<DataGridFeatures, RecordRow>;
  /** The type edits in its cell, and the viewer may write the field. */
  editable: boolean;
}) => {
  const { object, objectsById, referenceLabels, rememberLabel, runCell } = useRecordsGrid();
  const { cell, row } = context;
  const fieldContext = useMemo<FieldValueContext>(
    () => ({
      labelOf: (targetObjectId, recordId) =>
        referenceLabelOf(referenceLabels, targetObjectId, recordId),
      object,
      objects: objectsById,
      rememberLabel,
    }),
    [object, objectsById, referenceLabels, rememberLabel],
  );
  const commit = (value: JsonValue, label?: string) => {
    const targetId = attribute.config.reference?.targetObjectId;
    if (label !== undefined && targetId !== undefined && value !== null) {
      rememberLabel(targetId, String(value), label);
    }
    cell.setValue(value);
    cell.table.stopEditing();
  };
  return createElement(Cell, {
    attribute,
    context: fieldContext,
    editing: editable
      ? { active: cell.getIsEditing(), cancel: () => cell.table.stopEditing(), commit }
      : null,
    meta: row.original.cells[attribute.id] ?? null,
    onRun: runCell(attribute, row.id),
    recordId: row.id,
    value: context.getValue<JsonValue | undefined>() ?? null,
  });
};
