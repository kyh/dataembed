"use client";

import type { ColumnDef } from "@tanstack/react-table";
import * as React from "react";
import { DataGrid } from "./data-grid";
import { getDataGridAddColumn } from "./data-grid-add-column";
import { DataGridFilterMenu } from "./data-grid-filter-menu";
import { DataGridKeyboardShortcuts } from "./data-grid-keyboard-shortcuts";
import { DataGridRowHeightMenu } from "./data-grid-row-height-menu";
import { DataGridSortMenu } from "./data-grid-sort-menu";
import { DataGridViewMenu } from "./data-grid-view-menu";
import { useDataGrid } from "../../hooks/use-data-grid";
import { useWindowSize } from "../../hooks/use-window-size";
import type { CellOpts, CellSelectOption } from "../../lib/data-grid-types";

/** Creates a CellOpts config for a given variant */
function createCellConfig(variant: CellOpts["variant"]): CellOpts {
  switch (variant) {
    case "select":
      return { variant: "select", options: [] };
    case "multi-select":
      return { variant: "multi-select", options: [] };
    case "number":
      return { variant: "number" };
    case "file":
      return { variant: "file" };
    case "long-text":
      return { variant: "long-text" };
    case "checkbox":
      return { variant: "checkbox" };
    case "date":
      return { variant: "date" };
    case "url":
      return { variant: "url" };
    case "short-text":
    default:
      return { variant: "short-text" };
  }
}

export interface DataGridContainerProps<T> {
  initialData: T[];
  initialColumns: ColumnDef<T>[];
  getRowId: (row: T, index: number) => string;
  createNewRow: () => T;
  createNewRows: (count: number) => T[];
  pinnedColumns: string[];
  defaultColumnId: string;
}

export function DataGridContainer<T>({
  initialData,
  initialColumns,
  getRowId,
  createNewRow,
  createNewRows,
  pinnedColumns,
  defaultColumnId,
}: DataGridContainerProps<T>) {
  const windowSize = useWindowSize({ defaultHeight: 760 });
  const [data, setData] = React.useState<T[]>(initialData);
  const [columns, setColumns] = React.useState<ColumnDef<T>[]>(initialColumns);

  const onColumnUpdate = React.useCallback(
    (
      columnId: string,
      updates: Partial<{
        label: string;
        variant: CellOpts["variant"];
        prompt: string;
        options: CellSelectOption[];
      }>,
    ) => {
      setColumns((prev) =>
        prev.map((col): ColumnDef<T> => {
          if (col.id !== columnId) return col;

          const currentMeta = col.meta ?? {};
          const currentCell = currentMeta.cell ?? { variant: "short-text" as const };

          // If variant is changing, create new cell config; otherwise keep current
          let newCell: CellOpts =
            updates.variant && updates.variant !== currentCell.variant
              ? createCellConfig(updates.variant)
              : currentCell;

          // If options are provided and this is a select type, update them
          if (updates.options !== undefined) {
            const cellVariant = newCell.variant;
            if (cellVariant === "select" || cellVariant === "multi-select") {
              newCell = {
                ...newCell,
                options: updates.options,
              } as CellOpts;
            }
          }

          return {
            ...col,
            header: updates.label ?? col.header,
            meta: {
              ...currentMeta,
              label: updates.label ?? currentMeta.label,
              cell: newCell,
              prompt: updates.prompt ?? currentMeta.prompt,
            },
          } as ColumnDef<T>;
        }),
      );
    },
    [],
  );

  const onColumnDelete = React.useCallback((columnId: string) => {
    setColumns((prev) => prev.filter((col) => col.id !== columnId));
  }, []);

  const onColumnAdd = React.useCallback(
    (addConfig: {
      label: string;
      variant: CellOpts["variant"];
      prompt: string;
      options?: CellSelectOption[];
      insertAfterColumnId?: string;
    }) => {
      const newId = `column_${Date.now()}`;

      // Create cell config with options if provided for select types
      let cellConfig = createCellConfig(addConfig.variant);
      if (
        addConfig.options &&
        (addConfig.variant === "select" || addConfig.variant === "multi-select")
      ) {
        cellConfig = { ...cellConfig, options: addConfig.options } as CellOpts;
      }

      const newColumn: ColumnDef<T> = {
        id: newId,
        accessorKey: newId,
        header: addConfig.label,
        meta: {
          label: addConfig.label,
          cell: cellConfig,
          prompt: addConfig.prompt || undefined,
        },
      };

      setColumns((prev) => {
        if (!addConfig.insertAfterColumnId) return [...prev, newColumn];
        const idx = prev.findIndex((col) => col.id === addConfig.insertAfterColumnId);
        if (idx === -1) return [...prev, newColumn];
        const result = [...prev];
        result.splice(idx + 1, 0, newColumn);
        return result;
      });

      // Initialize the new column data in all existing rows
      setData((prev) =>
        prev.map((row) => ({
          ...row,
          [newId]: "",
        })),
      );
    },
    [],
  );

  const effectiveColumns = React.useMemo(() => [...columns, getDataGridAddColumn<T>()], [columns]);

  const { table, tableMeta, hasSelection, ...dataGridProps } = useDataGrid<T>({
    data,
    onDataChange: setData,
    columns: effectiveColumns,
    getRowId,
    onRowAdd: () => {
      setData((prev) => [...prev, createNewRow()]);
      return { rowIndex: data.length, columnId: defaultColumnId };
    },
    onRowsAdd: (count) => {
      setData((prev) => [...prev, ...createNewRows(count)]);
    },
    onRowsDelete: (rows) => {
      setData((prev) => prev.filter((row) => !rows.includes(row)));
    },
    onFilesUpload: async ({ files }) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      return files.map((file) => ({
        id: crypto.randomUUID(),
        name: file.name,
        size: file.size,
        type: file.type,
        url: URL.createObjectURL(file),
      }));
    },
    onFilesDelete: async () => {
      // TODO: implement actual file deletion
    },
    onColumnUpdate,
    onColumnDelete,
    onColumnAdd,
    onEnrichColumn: () => {
      // TODO: implement column enrichment
    },
    initialState: {
      columnPinning: {
        left: pinnedColumns,
        right: ["add-column"],
      },
    },
    enableSearch: true,
    enablePaste: true,
  });

  return (
    <>
      <div
        role="toolbar"
        aria-orientation="horizontal"
        className="flex items-center gap-2 justify-self-end p-2 [grid-area:toolbar]"
      >
        <DataGridFilterMenu table={table} align="end" />
        <DataGridSortMenu table={table} align="end" />
        <DataGridRowHeightMenu table={table} align="end" />
        <DataGridViewMenu table={table} align="end" />
      </div>
      <div className="flex flex-col [grid-area:main]">
        <DataGrid
          {...dataGridProps}
          table={table}
          tableMeta={tableMeta}
          hasSelection={hasSelection}
          height={windowSize.height - 48}
        />
        <DataGridKeyboardShortcuts enableSearch={!!dataGridProps.searchState} />
      </div>
    </>
  );
}
