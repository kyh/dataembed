"use client";

import { ClipboardCopyIcon, CopyPlusIcon, FilterIcon, FilterXIcon } from "lucide-react";
import { DropdownMenuItem, DropdownMenuSeparator } from "@repo/ui/components/dropdown-menu";
import { toast } from "@repo/ui/components/sonner";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordsChanged } from "@repo/contract/object/object-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import type {
  ContextMenuItemsRenderer,
  ContextMenuTarget,
} from "@repo/datagrid/components/data-grid/data-grid-context-menu";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import { getValueFilterCondition } from "@repo/datagrid/lib/filter-utils";
import type { CopyFormat } from "@/lib/export-rows";
import { COPY_FORMATS, tableText } from "@/lib/export-rows";
import { showError } from "@/lib/show-error";

/** What a copy of the record starts with: every value a create takes, but its key's. */
export const duplicateValuesOf = (attributes: readonly Attribute[], row: RecordRow) => {
  const values: Record<string, JsonValue> = {};

  for (const attribute of attributes) {
    const value = row.values[attribute.id];

    if (
      attribute.writable.create &&
      !attribute.isPrimaryKey &&
      hasLiveColumn(attribute) &&
      value !== undefined &&
      value !== null
    ) {
      values[attribute.id] = value;
    }
  }

  return values;
};

interface RecordMenuOptions {
  attributes: readonly Attribute[];
  copyColumns: () => Attribute[];
  create: (values: Record<string, JsonValue>[]) => Promise<{ records: RecordRow[] }>;
  filterFields: readonly FilterField[];
  object: CrmObject;
  onFilterAdd: (condition: FilterCondition) => void;
  rows: readonly RecordRow[];
}

const copyRows = async (columns: readonly Attribute[], rows: RecordRow[], format: CopyFormat) => {
  const text = tableText(
    {
      columns: columns.map((column) => column.label),
      rows: rows.map((row) => columns.map((column) => row.values[column.id] ?? null)),
    },
    format,
  );

  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${rows.length === 1 ? "1 row" : `${rows.length} rows`}`);
  } catch {
    toast.error("Couldn't copy to the clipboard");
  }
};

const FilterItems = ({
  cell,
  filterFields,
  onFilterAdd,
  rows,
}: Pick<ContextMenuTarget, "cell"> &
  Pick<RecordMenuOptions, "filterFields" | "onFilterAdd" | "rows">) => {
  const field = filterFields.find(
    (candidate) => candidate.id === cell?.columnId && candidate.related === undefined,
  );

  const row = rows.find((candidate) => candidate.id === cell?.rowId);

  if (!cell || !field || !row) {
    return null;
  }

  const value = row.values[cell.columnId];
  const keep = getValueFilterCondition(field, value, false);
  const leaveOut = getValueFilterCondition(field, value, true);

  return (
    <>
      {keep || leaveOut ? <DropdownMenuSeparator /> : null}
      {keep ? (
        <DropdownMenuItem onClick={() => onFilterAdd(keep)}>
          <FilterIcon />
          Filter by this value
        </DropdownMenuItem>
      ) : null}
      {leaveOut ? (
        <DropdownMenuItem onClick={() => onFilterAdd(leaveOut)}>
          <FilterXIcon />
          Exclude this value
        </DropdownMenuItem>
      ) : null}
    </>
  );
};

/**
 * The records grid's own items in a cell's menu: filter the view by the cell's value or leave it
 * out, duplicate the rows' records (a create, so final), and copy the rows as CSV or Markdown.
 */
export const recordMenuItems = (options: RecordMenuOptions) => {
  const { attributes, copyColumns, create, filterFields, object, onFilterAdd, rows } = options;

  const duplicate = async (targets: RecordRow[]) => {
    try {
      const { records } = await create(targets.map((row) => duplicateValuesOf(attributes, row)));
      toast.success(recordsChanged(object, records.length, "duplicated"), {
        description:
          "Creating a record is final, so there's no Undo: delete the copy to take it back.",
      });
    } catch (error) {
      showError(error instanceof Error ? error : "The record couldn't be duplicated.");
    }
  };

  const renderItems: ContextMenuItemsRenderer = ({ cell, rowIds }) => {
    const targets = rows.filter((row) => rowIds.includes(row.id));

    const canDuplicate =
      object.writeAccess.insert.allowed &&
      targets.length > 0 &&
      targets.length <= MAX_CREATE_RECORDS;

    return (
      <>
        <FilterItems
          cell={cell}
          filterFields={filterFields}
          onFilterAdd={onFilterAdd}
          rows={rows}
        />
        {targets.length > 0 ? <DropdownMenuSeparator /> : null}
        {canDuplicate ? (
          <DropdownMenuItem
            onClick={() => {
              void duplicate(targets);
            }}
          >
            <CopyPlusIcon />
            {targets.length > 1 ? `Duplicate ${targets.length} records` : "Duplicate record"}
          </DropdownMenuItem>
        ) : null}
        {targets.length > 0
          ? COPY_FORMATS.map(({ format, label }) => (
              <DropdownMenuItem
                key={format}
                onClick={() => {
                  void copyRows(copyColumns(), targets, format);
                }}
              >
                <ClipboardCopyIcon />
                Copy as {label}
              </DropdownMenuItem>
            ))
          : null}
      </>
    );
  };

  return renderItems;
};
