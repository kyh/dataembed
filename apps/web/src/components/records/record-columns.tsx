"use client";

import Link from "next/link";
import { Maximize2Icon, PlusIcon } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@repo/ui/components/button";
import { iconComponent } from "@repo/ui/components/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { getDataGridSelectColumn } from "@repo/datagrid/components/data-grid/data-grid-select-column";
import { SELECT_COLUMN_ID } from "@repo/datagrid/lib/data-grid-columns";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { PluginTypeInfo } from "@/lib/attribute-types";
import { cellOptsOf, isAddressableRecordId, typeIconOf } from "@/lib/attribute-types";
import { jsonText } from "@/lib/record-values";
import { appRegistry } from "@/plugins/registry";

import { PluginCell, ReferenceCell } from "./grid-cells";

type RecordColumn = ColumnDef<DataGridFeatures, RecordRow>;

const OPEN_COLUMN_ID = "open";
const ADD_FIELD_COLUMN_ID = "add-field";

/** Utility columns pinned before the attribute columns. */
export const LEADING_COLUMN_IDS = [SELECT_COLUMN_ID, OPEN_COLUMN_ID];

const defaultWidthOf = (attribute: Attribute): number => {
  switch (attribute.type) {
    case "checkbox":
    case "rating": {
      return 110;
    }
    case "number":
    case "currency":
    case "date": {
      return 140;
    }
    case "long_text":
    case "json": {
      return 260;
    }
    default: {
      return appRegistry.fieldType(attribute.type)?.binding.grid.defaultWidth ?? 180;
    }
  }
};

/** JSON values edit as compact JSON text in the long-text cell (`groupCellUpdates` parses it). */
const jsonCellValue = (value: JsonValue | undefined): JsonValue => {
  const text = jsonText(value);
  return text === "" ? null : text;
};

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

const attributeColumn = (
  attribute: Attribute,
  pluginTypeInfo: (type: string) => PluginTypeInfo | null,
): RecordColumn => {
  const base: RecordColumn = {
    accessorFn: (row) =>
      attribute.type === "json"
        ? jsonCellValue(row.values[attribute.id])
        : row.values[attribute.id],
    enableCellEditing: attribute.writable.update,
    enableSorting: attribute.sortable,
    id: attribute.id,
    meta: {
      icon: iconComponent(typeIconOf(attribute.type, pluginTypeInfo(attribute.type))),
      label: attribute.label,
    },
    size: defaultWidthOf(attribute),
  };
  const cellOpts = cellOptsOf(attribute);
  if (cellOpts) {
    return { ...base, meta: { ...base.meta, cell: cellOpts } };
  }
  if (attribute.type === "record_reference") {
    return {
      ...base,
      cell: (context) => <ReferenceCell attribute={attribute} context={context} />,
    };
  }
  // Plugin types render their own cell and are written by their plugin, not typed into.
  return {
    ...base,
    cell: (context) => <PluginCell attribute={attribute} context={context} />,
    enableCellEditing: false,
  };
};

interface RecordColumnsOptions {
  attributes: Attribute[];
  object: CrmObject;
  /** Null when fields can't be added here. */
  onAddField: (() => void) | null;
  pluginTypeInfo: (type: string) => PluginTypeInfo | null;
  /** The slug of the workspace the grid is in, which its record links start with. */
  workspace: string;
}

/** Grid columns for an object: select, open, one per attribute, and the "add field" column. */
export const buildRecordColumns = ({
  attributes,
  object,
  onAddField,
  pluginTypeInfo,
  workspace,
}: RecordColumnsOptions): RecordColumn[] => [
  getDataGridSelectColumn<RecordRow>({ showRowNumbers: true }),
  openColumn(object, workspace),
  ...attributes.map((attribute) => attributeColumn(attribute, pluginTypeInfo)),
  ...(onAddField ? [addFieldColumn(onAddField)] : []),
];
