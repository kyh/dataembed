"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { InfoIcon, Trash2Icon } from "lucide-react";
import { functionalUpdate } from "@tanstack/react-table";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { deleteRecordsPrompt } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/text";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { DataGridActionBar } from "@repo/datagrid/components/data-grid/data-grid-action-bar";
import { DataGridRowCount } from "@repo/datagrid/components/data-grid/data-grid-row-count";
import { DataGridRowHeightMenu } from "@repo/datagrid/components/data-grid/data-grid-row-height-menu";
import { DataGridViewMenu } from "@repo/datagrid/components/data-grid/data-grid-view-menu";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import { useSelectedRowIds } from "@repo/datagrid/hooks/use-data-grid-selection";
import { getDisplayColumns } from "@repo/datagrid/lib/data-grid-columns";
import type {
  CellPosition,
  RowAddResult,
  RowsDeleteOutcome,
} from "@repo/datagrid/lib/data-grid-types";
import { useReferenceLabels } from "@repo/plugin-sdk/app";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { ExportMenu } from "@/components/app/export-menu";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useElementHeight } from "@/hooks/use-element-height";
import { passwordAction } from "@/components/app/give-password";

import { CellPeek } from "./cell-peek-dialog";
import { fieldsToAskOnCreate, NewRecordDialog } from "./new-record-dialog";
import { RecordsGridProvider } from "./records-context";
import type { RecordsGridContextValue } from "./records-context";
import { recordMenuItems } from "./record-context-menu";
import { RecordsEmptyState } from "./records-empty-state";
import { useExportRecords } from "./use-export-records";
import { useExactCount } from "./use-exact-count";
import { useRecordList } from "./use-record-list";
import { useViewFrame } from "./view-frame";
import { YoursMarker } from "./view-toolbar";

const MAX_PASTE_ROWS = 50;

interface RecordAsk {
  answer: (added: RowAddResult | null) => void;
}

type TableViewProps = Omit<HostViewTypeProps, "onOptionsChange" | "options"> & {
  notice?: ReactNode;
};

/**
 * The host's own view type and every other type's `Original`, which shows `notice` above it ("this
 * board shows as a table"). Columns, column menus and record actions come from the page.
 */
export const TableView = ({
  attributes,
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
  const { clearSearch, grid: frameGrid, runAction, toolbar } = useViewFrame();
  const { attributesById, columns, groupCellUpdates, recordActions } = frameGrid;
  const { height, ref: gridAreaRef } = useElementHeight();

  const filtered = query.filter.conditions.length > 0 || query.search !== "";
  const listQuery = { ...query, object: object.id };
  const list = useRecordList(listQuery, object);
  const [peek, setPeek] = useState<CellPosition | null>(null);
  const exact = useExactCount(listQuery, list.status);
  const total = exact.total ?? list.total;
  const references = useReferenceLabels(list.referenceLabels);

  const {
    cancel: handleCancelExport,
    progress: exportProgress,
    start: startExport,
  } = useExportRecords(listQuery, object.labelPlural);

  const gridContext = useMemo<RecordsGridContextValue>(
    () => ({ fieldContext: { ...references, object, objects } }),
    [object, objects, references],
  );

  const createRecord = list.create;
  const canAdd = object.writeAccess.insert.allowed && object.writeAccess.update.allowed;
  const toAsk = fieldsToAskOnCreate(attributes);
  const allRowsLoaded = list.status.kind === "ready" && list.status.more.kind === "none";
  const [asking, setAsking] = useState<RecordAsk | null>(null);

  const focusColumnId =
    object.labelAttributeId ??
    [...attributesById.values()].find((attribute) => attribute.writable.update)?.id;

  const addRecord = async (values: Record<string, JsonValue>) => {
    const {
      records: [record],
    } = await createRecord({ at: "top", records: [{ values }] });

    return record ? { columnId: focusColumnId, rowId: record.id } : null;
  };

  const addOne =
    toAsk.length === 0
      ? () => addRecord({})
      : () =>
          // oxlint-disable-next-line promise/avoid-new -- the grid's row add waits on a dialog answered by events, and Promise.withResolvers is newer than Next's browser targets (and not in its polyfills)
          new Promise<RowAddResult | null>((resolve) => {
            setAsking({ answer: resolve });
          });

  const answer = (added: RowAddResult | null) => {
    asking?.answer(added);
    setAsking(null);
  };

  const deleteRecords = async (recordIds: string[]) => {
    const { description, title } = deleteRecordsPrompt(object, recordIds.length);

    const dialog = alertDialog.open(title, {
      action: {
        label: "Delete",
        onClick: async () => {
          await list.remove.mutateAsync({ object: object.id, recordIds, workspace });
        },
        variant: "destructive",
      },
      description,
    });

    return (
      (await dialog.outcome) === "confirmed" ? "deleted" : "kept"
    ) satisfies RowsDeleteOutcome;
  };

  const grid = useDataGrid<RecordRow>({
    columns,
    data: list.rows,
    getRowId: (row) => row.id,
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
    onCellPeek: setPeek,
    onRedo: list.redo,
    onRowAdd: canAdd ? addOne : undefined,
    onRowsAdd:
      canAdd && toAsk.length === 0 && allRowsLoaded
        ? async (count) => {
            const { records } = await createRecord({
              at: "end",
              records: Array.from({ length: count }, () => ({ values: {} })),
            });

            return records.map((record) => record.id);
          }
        : undefined,
    onRowsDelete: object.writeAccess.delete.allowed ? deleteRecords : undefined,
    onUndo: list.undo,
    onViewChange: (updater) =>
      onConfigChange((previous) => ({ ...previous, ...functionalUpdate(updater, previous) })),
    readOnly: !object.writeAccess.update.allowed,
    view: config,
  });

  const shownFields = () =>
    getDisplayColumns(grid.table).flatMap((column) => {
      const attribute = attributesById.get(column.id);

      return attribute ? [attribute] : [];
    });

  const renderContextMenuItems = recordMenuItems({
    attributes,
    copyColumns: shownFields,
    create: (values) =>
      createRecord({
        at: "top",
        records: values.map((recordValues) => ({ values: recordValues })),
      }),
    filterFields: toolbar.filterFields,
    object,
    onFilterAdd: frameGrid.onFilterAdd,
    rows: list.rows,
  });

  const rowAdd = grid.table.getRowAddStatus();
  const selectedRowIds = useSelectedRowIds(grid.table);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the records checked in the grid (read from its store above) into the page's state through `onSelectionChange`; the grid has no selection callback to call it from
  useEffect(() => onSelectionChange(selectedRowIds), [onSelectionChange, selectedRowIds]);
  const listKey = JSON.stringify([query.filter, query.search, query.sorts]);
  const selectedForListKey = useRef(listKey);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- resets the grid's own store, where records are checked, when the filter, search or sorts change, since they list other records; a `key` would remount the grid, its scroll and focus with it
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
        count={total ? countLabel(total) : null}
      />
      <Toolbar>
        <DataGridRowHeightMenu table={grid.table} />
        {toolbar.customization.mine.includes("rowHeight") ? (
          <YoursMarker
            part="row height"
            onReset={() => toolbar.customization.reset(["rowHeight"])}
          />
        ) : null}
        <DataGridViewMenu table={grid.table} />
        <DataGridRowCount
          table={grid.table}
          status={exact.status}
          exactCount={exact.offer}
          noun={{
            one: object.labelSingular.toLowerCase(),
            other: object.labelPlural.toLowerCase(),
          }}
          className="hidden text-xs sm:block"
        />
        <ExportMenu
          disabled={list.total?.count === 0}
          progress={exportProgress}
          onCancel={handleCancelExport}
          onExport={(format) => startExport(format, shownFields())}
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
          status={list.status}
          renderColumnMenuItems={frameGrid.renderColumnMenuItems}
          renderContextMenuItems={renderContextMenuItems}
          failureAction={passwordAction}
          emptyState={
            <RecordsEmptyState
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
      {peek ? (
        <CellPeek
          attributesById={attributesById}
          object={object}
          onClose={() => setPeek(null)}
          peek={peek}
          referenceLabels={list.referenceLabels}
          rows={list.rows}
        />
      ) : null}
      {asking ? (
        <NewRecordDialog
          fields={toAsk}
          object={object}
          onClose={() => answer(null)}
          onCreate={async (values) => answer(await addRecord(values))}
        />
      ) : null}
    </RecordsGridProvider>
  );
};
