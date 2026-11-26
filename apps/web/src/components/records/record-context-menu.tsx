"use client";

import type { Field } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { recordsChanged } from "@repo/contract/object/object-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type {
  ContextMenuItemsRenderer,
  ContextMenuTarget,
} from "@repo/datagrid/components/data-grid/data-grid-context-menu";
import type { FilterField } from "@repo/datagrid/lib/filter-utils";
import { getValueFilterCondition } from "@repo/datagrid/lib/filter-utils";
import { DropdownMenuItem, DropdownMenuSeparator } from "@repo/ui/components/dropdown-menu";
import { toast } from "@repo/ui/components/sonner";
import { ClipboardCopyIcon, CopyPlusIcon, FilterIcon, FilterXIcon } from "lucide-react";

import type { CopyFormat } from "@/lib/export-rows";
import { COPY_FORMATS, tableText } from "@/lib/export-rows";
import { showError } from "@/lib/show-error";

/** What a copy of the record starts with: every value a create takes, but its key's. */
export const duplicateValuesOf = (fields: readonly Field[], row: CrmRecord) => {
  const values: Record<string, JsonValue> = {};

  for (const field of fields) {
    const value = row.values[field.id];

    if (
      field.writable.create &&
      !field.isPrimaryKey &&
      hasLiveColumn(field) &&
      value !== undefined &&
      value !== null
    ) {
      values[field.id] = value;
    }
  }

  return values;
};

interface RecordMenuOptions {
  fields: readonly Field[];
  copyColumns: () => Field[];
  create: (values: Record<string, JsonValue>[]) => Promise<{ records: CrmRecord[] }>;
  filterFields: readonly FilterField[];
  object: CrmObject;
  onFilterAdd: (condition: FilterCondition) => void;
  rows: readonly CrmRecord[];
}

const copyRows = async (columns: readonly Field[], rows: CrmRecord[], format: CopyFormat) => {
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
        <DropdownMenuItem
          onClick={() => {
            onFilterAdd(keep);
          }}
        >
          <FilterIcon />
          Filter by this value
        </DropdownMenuItem>
      ) : null}
      {leaveOut ? (
        <DropdownMenuItem
          onClick={() => {
            onFilterAdd(leaveOut);
          }}
        >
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
  const { fields, copyColumns, create, filterFields, object, onFilterAdd, rows } = options;

  const duplicate = async (targets: CrmRecord[]) => {
    try {
      const { records } = await create(targets.map((row) => duplicateValuesOf(fields, row)));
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
      object.writeAccess.create.allowed &&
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
