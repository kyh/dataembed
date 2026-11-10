"use client";

import { useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { InfoIcon, Trash2Icon } from "lucide-react";
import { functionalUpdate } from "@tanstack/react-table";
import type { Updater } from "@tanstack/react-table";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { ViewSharedConfig } from "@repo/contract/crm/view-schema";
import { recordCount } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/text";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { DataGridActionBar } from "@repo/datagrid/components/data-grid/data-grid-action-bar";
import { DataGridRowCount } from "@repo/datagrid/components/data-grid/data-grid-row-count";
import { DataGridRowHeightMenu } from "@repo/datagrid/components/data-grid/data-grid-row-height-menu";
import { DataGridViewMenu } from "@repo/datagrid/components/data-grid/data-grid-view-menu";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import { useSelectedRowIds } from "@repo/datagrid/hooks/use-data-grid-selection";
import { getDisplayColumns } from "@repo/datagrid/lib/data-grid-columns";
import type { RowsDeleteOutcome } from "@repo/datagrid/lib/data-grid-types";
import type { GridColumnLayout } from "@repo/datagrid/lib/view-layout";
import {
  getGridColumnLayout,
  getSortingState,
  getSortItems,
  getViewColumns,
} from "@repo/datagrid/lib/view-layout";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { ExportMenu } from "@/components/app/export-menu";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useElementHeight } from "@/hooks/use-element-height";

import { RecordsGridProvider, useReferenceLabels } from "./records-context";
import type { RecordsGridContextValue } from "./records-context";
import { RecordsEmptyState } from "./records-empty-state";
import { useExportRecords } from "./use-export-records";
import { useRecordList } from "./use-record-list";
import { useViewFrame } from "./view-frame";
import { YoursPart } from "./view-toolbar";

const MAX_PASTE_ROWS = 50;

type TableViewProps = Omit<HostViewTypeProps, "onOptionsChange" | "options"> & {
  notice?: ReactNode;
};

const withLayout = <K extends keyof GridColumnLayout>(
  config: ViewSharedConfig,
  key: K,
  updater: Updater<GridColumnLayout[K]>,
  {
    attributeIds,
    leadingColumnIds,
  }: { attributeIds: string[]; leadingColumnIds: readonly string[] },
): ViewSharedConfig => {
  const current = getGridColumnLayout(config.columns, { leadingColumnIds: [...leadingColumnIds] });
  const next = { ...current, [key]: functionalUpdate(updater, current[key]) };
  return { ...config, columns: getViewColumns(next, attributeIds) };
};

/**
 * The host's own view type and every other type's `Original`, which shows `notice` above it ("this
 * board shows as a table"). Columns, column menus and record actions come from the page.
 */
export const TableView = ({
  attributes: allAttributes,
  config,
  Header,
  notice,
  object,
  objects,
  onConfigChange,
  onSelectionChange,
  query,
  Toolbar,
}: TableViewProps) => {
  const workspace = useWorkspaceSlug();
  const { clearSearch, grid: frameGrid, runAction } = useViewFrame();
  const { columns, groupCellUpdates, leadingColumnIds, recordActions } = frameGrid;
  const attributes = useMemo(() => allAttributes.filter(isVisibleAttribute), [allAttributes]);
  const attributesById = useMemo(
    () => new Map(attributes.map((attribute) => [attribute.id, attribute])),
    [attributes],
  );
  const attributeIds = useMemo(() => attributes.map((attribute) => attribute.id), [attributes]);
  const { height, ref: gridAreaRef } = useElementHeight();

  const filtered = query.filter.conditions.length > 0 || query.search !== "";
  const list = useRecordList({
    filter: query.filter,
    object: object.id,
    search: query.search,
    sorts: [...query.sorts],
    timeZone: query.timeZone,
  });
  const references = useReferenceLabels(list.referenceLabels);
  const {
    cancel: handleCancelExport,
    progress: exportProgress,
    start: startExport,
  } = useExportRecords(
    {
      filter: query.filter,
      object: object.id,
      search: query.search,
      sorts: query.sorts,
      timeZone: query.timeZone,
    },
    object.labelPlural,
  );

  const gridContext = useMemo<RecordsGridContextValue>(
    () => ({
      object,
      objectsById: objects,
      referenceLabels: references.labels,
      rememberLabel: references.remember,
    }),
    [object, objects, references.labels, references.remember],
  );

  const layoutOf = { attributeIds, leadingColumnIds };
  const layout = useMemo(
    () => getGridColumnLayout(config.columns, { leadingColumnIds: [...leadingColumnIds] }),
    [config.columns, leadingColumnIds],
  );
  const sorting = useMemo(() => getSortingState(config.sorts), [config.sorts]);

  const createRecord = list.create;
  // The grid adds a blank row, then edits it.
  const canAdd = object.writeAccess.insert.allowed && object.writeAccess.update.allowed;
  const focusColumnId =
    object.labelAttributeId ?? attributes.find((attribute) => attribute.writable.update)?.id;
  const addRecord = async () => {
    const {
      records: [record],
    } = await createRecord({ at: "top", records: [{ values: {} }] });
    return record ? { columnId: focusColumnId, rowId: record.id } : null;
  };

  const deleteRecords = async (recordIds: string[]): Promise<RowsDeleteOutcome> => {
    const dialog = alertDialog.open(`Delete ${recordCount(object, recordIds.length)}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await list.remove.mutateAsync({ object: object.id, recordIds, workspace });
        },
        variant: "destructive",
      },
      description: "They're deleted from your database. This can't be undone.",
    });
    return (await dialog.outcome) === "confirmed" ? "deleted" : "kept";
  };

  const grid = useDataGrid<RecordRow>({
    columns,
    data: list.rows,
    enablePaste: true,
    getRowId: (row) => row.id,
    manualSorting: true,
    maxRowsAdd: MAX_PASTE_ROWS,
    onCellsUpdate: (cells) => {
      const { unreadable, updates } = groupCellUpdates(cells, attributesById);
      const [first] = unreadable;
      if (first) {
        const { name } = first.expected;
        toast.error(
          unreadable.length === 1
            ? `${first.attribute.label} takes ${name}`
            : `${unreadable.length} fields take ${name}`,
          { description: first.expected.example },
        );
      }
      if (updates.length > 0) {
        list.updateMany(updates);
      }
    },
    onColumnOrderChange: (updater) =>
      onConfigChange((previous) => withLayout(previous, "columnOrder", updater, layoutOf)),
    onColumnPinningChange: (updater) =>
      onConfigChange((previous) => withLayout(previous, "columnPinning", updater, layoutOf)),
    onColumnSizingChange: (updater) =>
      onConfigChange((previous) => withLayout(previous, "columnSizing", updater, layoutOf)),
    onColumnVisibilityChange: (updater) =>
      onConfigChange((previous) => withLayout(previous, "columnVisibility", updater, layoutOf)),
    onRowAdd: canAdd ? addRecord : undefined,
    onRowHeightChange: (updater) =>
      onConfigChange((previous) => ({
        ...previous,
        rowHeight: functionalUpdate(updater, previous.rowHeight),
      })),
    onRowsAdd: canAdd
      ? async (count) => {
          const { records } = await createRecord({
            at: "end",
            records: Array.from({ length: count }, () => ({ values: {} })),
          });
          return records.map((record) => record.id);
        }
      : undefined,
    onRowsDelete: object.writeAccess.delete.allowed ? deleteRecords : undefined,
    onSortingChange: (updater) =>
      onConfigChange((previous) => ({
        ...previous,
        sorts: getSortItems(functionalUpdate(updater, getSortingState(previous.sorts))),
      })),
    readOnly: !object.writeAccess.update.allowed,
    state: { ...layout, rowHeight: config.rowHeight, sorting },
  });

  const rowAdd = grid.table.getRowAddStatus();
  const selectedRowIds = useSelectedRowIds(grid.table);
  useEffect(() => onSelectionChange(selectedRowIds), [onSelectionChange, selectedRowIds]);
  // Keyed on content: `query` is rebuilt on every view-config edit, and a column resize mustn't
  // uncheck rows.
  const listKey = JSON.stringify([query.filter, query.search, query.sorts]);
  const selectedForListKey = useRef(listKey);
  useEffect(() => {
    if (selectedForListKey.current !== listKey) {
      selectedForListKey.current = listKey;
      grid.table.select({ type: "clear" });
    }
  }, [grid.table, listKey]);

  return (
    <RecordsGridProvider value={gridContext}>
      <Header
        add={
          rowAdd.kind === "unavailable"
            ? undefined
            : {
                onClick: () => {
                  void grid.table.addRow();
                },
                pending: rowAdd.kind === "adding",
              }
        }
        count={countLabel(list.total, filtered)}
      />
      <Toolbar>
        <DataGridRowHeightMenu table={grid.table} />
        <YoursPart part="row height" path="rowHeight" />
        <DataGridViewMenu table={grid.table} />
        <DataGridRowCount
          table={grid.table}
          isLoading={list.query.data === undefined}
          total={list.total?.count}
          isTotalEstimate={list.total?.exact === false}
          noun={{
            one: object.labelSingular.toLowerCase(),
            other: object.labelPlural.toLowerCase(),
          }}
          className="hidden text-xs sm:block"
        />
        <ExportMenu
          disabled={list.total?.count === 0}
          progress={exportProgress?.loaded ?? null}
          onCancel={handleCancelExport}
          onExport={(format) =>
            startExport(
              format,
              getDisplayColumns(grid.table).flatMap((column) => {
                const attribute = attributesById.get(column.id);
                return attribute ? [attribute] : [];
              }),
            )
          }
        />
      </Toolbar>
      {notice ? (
        <output className="mx-4 mb-2 flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{notice}</span>
        </output>
      ) : null}
      <div ref={gridAreaRef} className="min-h-0 flex-1 px-4 pb-4">
        <DataGrid
          {...grid}
          height={height}
          isLoading={list.query.isPending}
          isLoadingMore={list.query.isFetchingNextPage}
          onEndReached={list.query.hasNextPage ? list.query.fetchNextPage : undefined}
          renderColumnMenuItems={frameGrid.renderColumnMenuItems}
          emptyState={
            <RecordsEmptyState
              read={readStateOf(list.query)}
              filtered={filtered}
              object={object}
              onClearFilters={() => {
                onConfigChange((previous) => ({
                  ...previous,
                  filter: { conditions: [], join: "and" },
                }));
                clearSearch();
              }}
            />
          }
        />
        <DataGridActionBar table={grid.table}>
          {(rowIds) => (
            <>
              {recordActions.map((action) => (
                <ActionBarItem
                  key={`${action.pluginId}:${action.id}`}
                  onClick={() => runAction(action, { object: object.id, recordIds: [...rowIds] })}
                >
                  <Icon name={action.icon} />
                  {action.title}
                </ActionBarItem>
              ))}
              {object.writeAccess.delete.allowed ? (
                <ActionBarItem
                  className="text-destructive"
                  onClick={() => {
                    void grid.table.deleteRows([...rowIds]);
                  }}
                >
                  <Trash2Icon />
                  Delete
                </ActionBarItem>
              ) : null}
            </>
          )}
        </DataGridActionBar>
      </div>
    </RecordsGridProvider>
  );
};
