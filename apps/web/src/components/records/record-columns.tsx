"use client";

import NextLink from "next/link";
import { Maximize2Icon, PlusIcon } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@repo/ui/components/button";
import { iconComponent } from "@repo/ui/components/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { Attribute } from "@repo/contract/field/field-schema";
import type { JsonValue, RecordRow } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordHref } from "@repo/contract/workspace/workspace-paths";
import { getDataGridSelectColumn } from "@repo/datagrid/components/data-grid/data-grid-select-column";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { appRegistry } from "@/plugins/registry";

import { GridFieldCell } from "./grid-field-cell";

type RecordColumn = ColumnDef<DataGridFeatures, RecordRow>;

const OPEN_COLUMN_ID = "open";
const ADD_FIELD_COLUMN_ID = "add-field";

const UNKNOWN_TYPE_WIDTH = 180;

const OpenRecordLink = ({ object, recordId }: { object: CrmObject; recordId: string }) => {
  const workspace = useWorkspaceSlug();

  return (
    <NextLink
      href={recordHref(workspace, object.slug, recordId)}
      aria-label={`Open ${object.labelSingular.toLowerCase()}`}
      className="-mx-2 flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none hover:bg-accent pointer-coarse:opacity-100 [[data-slot=data-grid-row]:hover_&]:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <Maximize2Icon className="size-3.5" />
    </NextLink>
  );
};

const openColumn = (object: CrmObject) =>
  ({
    cell: ({ row }) =>
      object.keyColumns === null ? null : <OpenRecordLink object={object} recordId={row.id} />,
    enableCellSelection: false,
    enableHiding: false,
    enableOrdering: false,
    enableResizing: false,
    enableSorting: false,
    header: () => <span className="sr-only">Open</span>,
    id: OPEN_COLUMN_ID,
    minSize: 32,
    size: 32,
  }) satisfies RecordColumn;

const addFieldColumn = (onAddField: () => void) =>
  ({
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
  }) satisfies RecordColumn;

const attributeColumn = (attribute: Attribute) => {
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
      cell: (context) => <GridFieldCell attribute={attribute} Cell={Cell} cell={context} />,
      enableCellEditing: editable,
    } satisfies RecordColumn;
  }

  return {
    ...base,
    cell: (context) => (
      <span className="flex h-full min-w-0 items-center">
        <span className="truncate">{valueText(context.getValue<JsonValue | undefined>())}</span>
      </span>
    ),
  } satisfies RecordColumn;
};

interface RecordColumnsOptions {
  attributes: readonly Attribute[];
  object: CrmObject;
  /** Null when the viewer may not add columns (`schema.change`). */
  onAddField: (() => void) | null;
}

export const buildRecordColumns = ({ attributes, object, onAddField }: RecordColumnsOptions) => [
  getDataGridSelectColumn<RecordRow>(),
  openColumn(object),
  ...attributes.map((attribute) => attributeColumn(attribute)),
  ...(onAddField ? [addFieldColumn(onAddField)] : []),
];
