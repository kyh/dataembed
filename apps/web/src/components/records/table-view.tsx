"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { InfoIcon, Trash2Icon } from "lucide-react";
import { functionalUpdate } from "@tanstack/react-table";
import type { RowSelectionState, Updater } from "@tanstack/react-table";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { ViewSharedConfig } from "@repo/contract/crm/view-schema";
import { recordCount } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { countLabel } from "@repo/contract/text";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { DataGridActionBar } from "@repo/datagrid/components/data-grid/data-grid-action-bar";
import { DataGridRowCount } from "@repo/datagrid/components/data-grid/data-grid-row-count";
import { DataGridRowHeightMenu } from "@repo/datagrid/components/data-grid/data-grid-row-height-menu";
import { DataGridViewMenu } from "@repo/datagrid/components/data-grid/data-grid-view-menu";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import { getDisplayColumns } from "@repo/datagrid/lib/data-grid-columns";
import type { GridColumnLayout } from "@repo/datagrid/lib/view-layout";
import {
  getGridColumnLayout,
  getSortingState,
  getSortItems,
  getViewColumns,
} from "@repo/datagrid/lib/view-layout";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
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

/** What the table reads of a view type's props (it takes no options), and its notice. */
type TableViewProps = Omit<HostViewTypeProps, "onOptionsChange" | "options"> & {
  notice?: ReactNode;
};

/** A grid layout change, folded back into the view's columns. */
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
 * The table view: the object's records as an editable grid, with its header (count, "Add"), the
 * toolbar's row height (marked "Yours" while the viewer's own), columns and row count, and the
 * selection's action bar. Every layout and sort change goes to the view (`onConfigChange`). It is
 * the host's own view type and every other type's `Original`, which shows `notice` above it ("this
 * board shows as a table"). Its columns, column menus and record actions come from the page
 * (`useViewFrame().grid`).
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
  const { clearSearch, grid: frameGrid, runner } = useViewFrame();
  const { run: runAction } = runner;
  const { columns, groupCellUpdates, leadingColumnIds, recordActions } = frameGrid;
  const attributes = useMemo(() => allAttributes.filter(isVisibleAttribute), [allAttributes]);
  const attributesById = useMemo(
    () => new Map(attributes.map((attribute) => [attribute.id, attribute])),
    [attributes],
  );
  const attributeIds = useMemo(() => attributes.map((attribute) => attribute.id), [attributes]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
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

  const changeSelection = (updater: Updater<RowSelectionState>) => {
    const next = functionalUpdate(updater, rowSelection);
    setRowSelection(next);
    onSelectionChange(Object.keys(next));
  };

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
  const canInsert = object.canInsert && object.primaryKey !== null;
  const focusColumnId =
    object.labelAttributeId ?? attributes.find((attribute) => attribute.writable.update)?.id;
  const addRecord = async () => {
    const {
      records: [record],
    } = await createRecord({ at: "top", records: [{ values: {} }] });
    return record ? { columnId: focusColumnId, rowId: record.id } : null;
  };

  const confirmDelete = (recordIds: string[]) =>
    alertDialog.open(`Delete ${recordCount(object, recordIds.length)}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await list.remove.mutateAsync({ object: object.id, recordIds, workspace });
          setRowSelection({});
          onSelectionChange([]);
        },
        variant: "destructive",
      },
      description: "They're deleted from your database. This can't be undone.",
    });

  const grid = useDataGrid<RecordRow>({
    columns,
    data: list.rows,
    enablePaste: true,
    getRowId: (row) => row.id,
    manualSorting: true,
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
    onRowAdd: canInsert ? addRecord : undefined,
    onRowHeightChange: (updater) =>
      onConfigChange((previous) => ({
        ...previous,
        rowHeight: functionalUpdate(updater, previous.rowHeight),
      })),
    onRowSelectionChange: changeSelection,
    onRowsAdd: canInsert
      ? async (count) => {
          await createRecord({
            at: "end",
            records: Array.from({ length: Math.min(count, MAX_PASTE_ROWS) }, () => ({
              values: {},
            })),
          });
        }
      : undefined,
    onRowsDelete: object.canDelete ? confirmDelete : undefined,
    onSortingChange: (updater) =>
      onConfigChange((previous) => ({
        ...previous,
        sorts: getSortItems(functionalUpdate(updater, getSortingState(previous.sorts))),
      })),
    readOnly: object.primaryKey === null,
    state: { ...layout, rowHeight: config.rowHeight, rowSelection, sorting },
  });

  const runOnSelection = (action: PluginActionInfo) =>
    runAction(action, { object: object.id, recordIds: grid.table.getSelectedRowIds() });

  return (
    <RecordsGridProvider value={gridContext}>
      <Header
        add={canInsert ? { onClick: () => grid.onRowAdd?.(), pending: list.creating } : undefined}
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
              error={list.query.error}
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
          {recordActions.map((action) => (
            <ActionBarItem
              key={`${action.pluginId}:${action.id}`}
              onClick={() => runOnSelection(action)}
            >
              <Icon name={action.icon} />
              {action.title}
            </ActionBarItem>
          ))}
          {object.canDelete ? (
            <ActionBarItem
              className="text-destructive"
              onClick={() => confirmDelete(grid.table.getSelectedRowIds())}
            >
              <Trash2Icon />
              Delete
            </ActionBarItem>
          ) : null}
        </DataGridActionBar>
      </div>
    </RecordsGridProvider>
  );
};
