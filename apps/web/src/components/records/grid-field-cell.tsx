"use client";

import { createElement, useMemo } from "react";
import type { ComponentType } from "react";
import type { CellContext } from "@tanstack/react-table";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { referenceLabelOf } from "@repo/contract/record/record-schema";
import { CANCEL } from "@repo/datagrid/lib/data-grid-edit";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type {
  FieldCellEditing,
  FieldCellProps,
  FieldValueContext,
} from "@repo/plugin-sdk/contributions/field-type-app";

import { useRecordsGrid } from "./records-context";

const IDLE: FieldCellEditing = { kind: "idle" };

/**
 * A field type's own cell in the records grid (`binding.Cell`), adapted from the grid's cell: the
 * row's value, the field context, and, where the grid lets the cell edit, its edit session. A
 * commit writes like any cell edit; a label it names (a newly linked record) shows at once.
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
  const { object, objectsById, referenceLabels, rememberLabel } = useRecordsGrid();
  const { cell, row } = context;
  const fieldContext = useMemo<FieldValueContext>(
    () => ({
      labelOf: (targetObjectId, recordId) =>
        referenceLabelOf(referenceLabels, targetObjectId, recordId),
      object,
      objects: objectsById,
    }),
    [object, objectsById, referenceLabels],
  );

  const getEditing = (): FieldCellEditing | null => {
    if (!cell.getCanEdit()) {
      return null;
    }
    if (!cell.getEditSession()) {
      return IDLE;
    }
    return {
      cancel: () => {
        cell.endEdit(CANCEL);
      },
      commit: (value, label) => {
        const outcome = cell.endEdit({ kind: "pick", value });
        const targetId = attribute.config.reference?.targetObjectId;
        if (
          outcome.kind === "committed" &&
          label !== undefined &&
          targetId !== undefined &&
          value !== null
        ) {
          rememberLabel(targetId, String(value), label);
        }
      },
      kind: "editing",
    };
  };

  return createElement(Cell, {
    attribute,
    context: fieldContext,
    editing: getEditing(),
    recordId: row.id,
    value: context.getValue<JsonValue | undefined>() ?? null,
  });
};
