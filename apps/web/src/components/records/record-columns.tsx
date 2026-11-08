"use client";

import Link from "next/link";
import { Maximize2Icon, PlusIcon } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@repo/ui/components/button";
import { iconComponent } from "@repo/ui/components/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isAddressableRecordId, recordHref } from "@repo/contract/record/record-schema";
import { getDataGridSelectColumn } from "@repo/datagrid/components/data-grid/data-grid-select-column";
import { SELECT_COLUMN_ID } from "@repo/datagrid/lib/data-grid-columns";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { appRegistry } from "@/plugins/registry";

import { GridFieldCell } from "./grid-field-cell";

type RecordColumn = ColumnDef<DataGridFeatures, RecordRow>;

const OPEN_COLUMN_ID = "open";
const ADD_FIELD_COLUMN_ID = "add-field";

/** Utility columns pinned before the attribute columns. */
export const LEADING_COLUMN_IDS = [SELECT_COLUMN_ID, OPEN_COLUMN_ID];

/** A column's width before anyone resizes it, for a type this build lacks. */
const UNKNOWN_TYPE_WIDTH = 180;

const openColumn = (object: CrmObject, workspace: string): RecordColumn => ({
  cell: ({ row }) =>
    object.primaryKey !== null && isAddressableRecordId(row.id) ? (
      <Link
        href={recordHref(workspace, object.slug, row.id)}
        aria-label={`Open ${object.labelSingular.toLowerCase()}`}
        className="-mx-2 flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none hover:bg-accent [[data-slot=data-grid-row]:hover_&]:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Maximize2Icon className="size-3.5" />
      </Link>
    ) : null,
  enableCellSelection: false,
  enableHiding: false,
  enableOrdering: false,
  enableResizing: false,
  enableSorting: false,
  header: () => <span className="sr-only">Open</span>,
  id: OPEN_COLUMN_ID,
  minSize: 32,
  size: 32,
});

/** The header's "+" after the last field: adds a column to the object's table. */
const addFieldColumn = (onAddField: () => void): RecordColumn => ({
  cell: () => null,
  enableCellSelection: false,
  enableHiding: false,
  enableOrdering: false,
  enableResizing: false,
  enableSorting: false,
  header: () => (
    <div className="flex h-full items-center justify-center">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button variant="ghost" size="icon-xs" aria-label="Add field" onClick={onAddField} />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipContent>Add field</TooltipContent>
      </Tooltip>
    </div>
  ),
  id: ADD_FIELD_COLUMN_ID,
  minSize: 44,
  size: 44,
});

/**
 * One attribute's column, by its type's grid binding: the grid's built-in cell (editable where
 * the viewer may write the field), the type's own cell (editable in place when the type says so),
 * else the value's text. Values pass through the type's codec (JSON as text).
 */
const attributeColumn = (attribute: Attribute): RecordColumn => {
  const fieldType = appRegistry.fieldType(attribute.type);
  const grid = fieldType?.binding.grid;
  const codec = grid?.codec;
  const base: RecordColumn = {
    accessorFn: (row) => {
      const value: JsonValue | undefined = row.values[attribute.id];
      return codec ? codec.toCell(value) : value;
    },
    enableCellEditing: false,
    enableSorting: attribute.sortable,
    id: attribute.id,
    meta: { icon: iconComponent(fieldType?.declaration.icon), label: attribute.label },
    size: grid?.defaultWidth ?? UNKNOWN_TYPE_WIDTH,
  };
  if (grid?.builtin) {
    return {
      ...base,
      enableCellEditing: attribute.writable.update,
      meta: { ...base.meta, cell: grid.builtin(attribute) },
    };
  }
  const Cell = fieldType?.binding.Cell;
  if (Cell) {
    const editable = attribute.writable.update && grid?.editsInCell === true;
    return {
      ...base,
      cell: (context) => (
        <GridFieldCell attribute={attribute} Cell={Cell} cell={context} editable={editable} />
      ),
      enableCellEditing: editable,
    };
  }
  return {
    ...base,
    cell: (context) => (
      <span className="flex h-full min-w-0 items-center">
        <span className="truncate">{valueText(context.getValue<JsonValue | undefined>())}</span>
      </span>
    ),
  };
};

interface RecordColumnsOptions {
  attributes: readonly Attribute[];
  object: CrmObject;
  /** Opens the new-field sheet; null when the viewer may not add columns (`schema.change`). */
  onAddField: (() => void) | null;
  /** The slug of the workspace the grid is in, which its record links start with. */
  workspace: string;
}

/**
 * Grid columns for an object: select, open, one per attribute (a table's fields are its
 * columns), then "add field" for a viewer who may add a column to its table.
 */
export const buildRecordColumns = ({
  attributes,
  object,
  onAddField,
  workspace,
}: RecordColumnsOptions): RecordColumn[] => [
  getDataGridSelectColumn<RecordRow>({ showRowNumbers: true }),
  openColumn(object, workspace),
  ...attributes.map((attribute) => attributeColumn(attribute)),
  ...(onAddField ? [addFieldColumn(onAddField)] : []),
];
