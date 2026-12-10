"use client";

import { screenSelectionOf } from "@repo/contract/agent/screen-show";
import { deleteRecordsPrompt } from "@repo/contract/object/object-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { SCREEN_SELECT_PARAM } from "@repo/contract/workspace/workspace-paths";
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
import { useFieldValueContext } from "@repo/plugin-sdk/app";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Icon } from "@repo/ui/components/icon";
import { hasContent } from "@repo/ui/lib/has-content";
import { functionalUpdate } from "@tanstack/react-table";
import { InfoIcon, Trash2Icon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { ExportMenu } from "#/components/app/export-menu.tsx";
import { passwordAction } from "#/components/app/give-password.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useElementHeight } from "#/hooks/use-element-height.ts";

import { CellPeek } from "./cell-peek-dialog.tsx";
import { fieldsToAskOnCreate, NewRecordDialog } from "./new-record-dialog.tsx";
import { recordMenuItems } from "./record-context-menu.tsx";
import { RecordsEmptyState } from "./records-empty-state.tsx";
import { RecordsGridContext } from "./records-grid-context.tsx";
import type { RecordsGridContextValue } from "./records-grid-context.tsx";
import { useExactCount } from "./use-exact-count.ts";
import { useExportRecords } from "./use-export-records.ts";
import { useRecordList } from "./use-record-list.ts";
import { useViewHost } from "./view-host-context.ts";
import { YoursMarker } from "./view-toolbar.tsx";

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
  fields,
  config,
  Header,
  notice,
  object,
  onConfigChange,
  onSelectionChange,
  query,
}: TableViewProps) => {
  const workspace = useWorkspaceSlug();
  const { clearSearch, grid: hostGrid, runAction, toolbar } = useViewHost();
  const { fieldsById, columns, groupCellUpdates, recordActions } = hostGrid;
  const { height, ref: gridAreaRef } = useElementHeight();

  const filtered = query.filter.conditions.length > 0 || query.search !== "";
  const listQuery = { ...query, object: object.id };
  const list = useRecordList(listQuery, object);
  const [peek, setPeek] = useState<CellPosition | null>(null);
  const exact = useExactCount(listQuery, list.status);
  const fieldContext = useFieldValueContext(list.referenceLabels);

  const {
    cancel: handleCancelExport,
    progress: exportProgress,
    start: startExport,
  } = useExportRecords(listQuery, object.labelPlural);

  const gridContext = useMemo<RecordsGridContextValue>(() => ({ fieldContext }), [fieldContext]);

  const createRecord = list.create;
  const canAdd = object.writeAccess.create.allowed && object.writeAccess.update.allowed;
  const toAsk = fieldsToAskOnCreate(fields);
  const allRowsLoaded = list.status.kind === "ready" && list.status.more.kind === "none";
  const [asking, setAsking] = useState<RecordAsk | null>(null);

  const focusColumnId =
    object.labelFieldId ?? [...fieldsById.values()].find((field) => field.writable.update)?.id;

  const addRecord = async (values: Record<string, JsonValue>) => {
    const {
      records: [record],
    } = await createRecord({ at: "top", records: [{ values }] });

    return record ? { columnId: focusColumnId, rowId: record.id } : null;
  };

  const addOne =
    toAsk.length === 0
      ? async () => await addRecord({})
      : async () =>
          // oxlint-disable-next-line promise/avoid-new -- the grid's row add waits on a dialog answered by events, and Promise.withResolvers is newer than Next's browser targets (and not in its polyfills)
          await new Promise<RowAddResult | null>((resolve) => {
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

  const grid = useDataGrid<CrmRecord>({
    columns,
    data: list.rows,
    getRowId: (row) => row.id,
    maxRowsAdd: MAX_PASTE_ROWS,
    onCellsUpdate: (cells) => {
      const { unreadable, updates } = groupCellUpdates(cells, fieldsById);
      const [first] = unreadable;

      if (first) {
        const { name } = first.expected;
        toast.error(
          unreadable.length === 1
            ? `${first.field.label} takes ${name}`
            : `${unreadable.length} fields take ${name}`,
          { description: first.expected.example },
        );
      }

      if (updates.length > 0) {
        list.update(updates);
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
    onViewChange: (updater) => {
      onConfigChange((previous) => ({ ...previous, ...functionalUpdate(updater, previous) }));
    },
    readOnly: !object.writeAccess.update.allowed,
    view: config,
  });

  const shownFields = () =>
    getDisplayColumns(grid.table).flatMap((column) => {
      const field = fieldsById.get(column.id);

      return field ? [field] : [];
    });

  const renderContextMenuItems = recordMenuItems({
    fields,
    copyColumns: shownFields,
    create: async (values) =>
      await createRecord({
        at: "top",
        records: values.map((recordValues) => ({ values: recordValues })),
      }),
    filterFields: toolbar.filterFields,
    object,
    onFilterAdd: hostGrid.onFilterAdd,
    rows: list.rows,
  });

  const rowAdd = grid.table.getRowAddStatus();
  const selectedRowIds = useSelectedRowIds(grid.table);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: mirrors the records checked in the grid (read from its store above) into the page's state through `onSelectionChange`; the grid has no selection callback to call it from
  useEffect(() => {
    onSelectionChange(selectedRowIds);
  }, [onSelectionChange, selectedRowIds]);
  const requestedSelection = useSearchParams().get(SCREEN_SELECT_PARAM);
  const awaitedSelection = useRef<{ request: string; waiting: Set<string> } | null>(null);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- nothing outside React: ticks the records the copilot's screen_show named in the URL (`?select=`) in the grid's own store as each page that lists them loads, adding to what is ticked so a record the person unticked stays unticked; a new request starts again
  useEffect(() => {
    if (requestedSelection === null) {
      return;
    }

    if (awaitedSelection.current?.request !== requestedSelection) {
      awaitedSelection.current = {
        request: requestedSelection,
        waiting: new Set(screenSelectionOf(requestedSelection)),
      };
    }

    const { waiting } = awaitedSelection.current;
    const arrived = list.rows.flatMap(({ id }) => (waiting.has(id) ? [id] : []));

    if (arrived.length === 0) {
      return;
    }

    for (const id of arrived) {
      waiting.delete(id);
    }

    grid.table.select({ rowIds: [...selectedRowIds, ...arrived], type: "rows" });
  }, [grid.table, list.rows, requestedSelection, selectedRowIds]);
  const listKey = JSON.stringify([query.filter, query.search, query.sorts]);
  const selectedForListKey = useRef(listKey);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- resets the grid's own store, where records are checked, when the filter, search or sorts change, since they list other records (ending a `?select=` request too, so its later pages tick nothing); a `key` would remount the grid, its scroll and focus with it
  useEffect(() => {
    if (selectedForListKey.current !== listKey) {
      selectedForListKey.current = listKey;
      awaitedSelection.current?.waiting.clear();
      grid.table.select({ type: "clear" });
    }
  }, [grid.table, listKey]);

  return (
    <RecordsGridContext value={gridContext}>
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
        count={
          <DataGridRowCount
            table={grid.table}
            status={exact.status}
            exactCount={exact.offer}
            noun={null}
          />
        }
      >
        <DataGridRowHeightMenu table={grid.table} />
        {toolbar.customization.mine.includes("rowHeight") ? (
          <YoursMarker
            part="row height"
            onReset={() => {
              toolbar.customization.reset(["rowHeight"]);
            }}
          />
        ) : null}
        <DataGridViewMenu table={grid.table} />
        <ExportMenu
          disabled={list.total?.count === 0}
          progress={exportProgress}
          onCancel={handleCancelExport}
          onExport={(format) => {
            void startExport(format, shownFields());
          }}
        />
      </Header>
      {hasContent(notice) ? (
        <output className="mx-4 mb-2 flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{notice}</span>
        </output>
      ) : null}
      <div ref={gridAreaRef} className="min-h-0 flex-1">
        <DataGrid
          {...grid}
          bleed
          height={height}
          status={list.status}
          renderColumnMenuItems={hostGrid.renderColumnMenuItems}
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
                  onClick={() => {
                    runAction(action, { object: object.id, recordIds: [...rowIds] });
                  }}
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
          fieldsById={fieldsById}
          object={object}
          onClose={() => {
            setPeek(null);
          }}
          peek={peek}
          referenceLabels={list.referenceLabels}
          rows={list.rows}
        />
      ) : null}
      {asking ? (
        <NewRecordDialog
          fields={toAsk}
          object={object}
          onClose={() => {
            answer(null);
          }}
          onCreate={async (values) => {
            answer(await addRecord(values));
          }}
        />
      ) : null}
    </RecordsGridContext>
  );
};
