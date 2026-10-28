"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trash2Icon } from "lucide-react";
import { functionalUpdate } from "@tanstack/react-table";
import type { RowSelectionState, Updater } from "@tanstack/react-table";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { alertDialog } from "@repo/ui/components/alert-dialog";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup } from "@repo/contract/crm/filter-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { DataGridActionBar } from "@repo/datagrid/components/data-grid/data-grid-action-bar";
import { DataGridFilterMenu } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import { DataGridRowCount } from "@repo/datagrid/components/data-grid/data-grid-row-count";
import { DataGridRowHeightMenu } from "@repo/datagrid/components/data-grid/data-grid-row-height-menu";
import { DataGridSortMenu } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { DataGridViewMenu } from "@repo/datagrid/components/data-grid/data-grid-view-menu";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import { getActiveFilterGroup } from "@repo/datagrid/lib/filter-utils";
import type { GridColumnLayout } from "@repo/datagrid/lib/view-layout";
import {
  getGridColumnLayout,
  getSortingState,
  getSortItems,
  getViewColumns,
} from "@repo/datagrid/lib/view-layout";
import { AppIcon } from "@/components/app/app-icon";
import { useSetPageContext } from "@/components/app/page-context";
import { FieldEditorSheet } from "@/components/fields/field-editor-sheet";
import { useActionRunner } from "@/components/plugins/action-runner";
import { PluginSetupNotice } from "@/components/plugins/plugin-setup-notice";
import { pluginsNeedingSetup } from "@/components/plugins/plugins-needing-setup";
import {
  actionAppliesTo,
  useObjectActions,
  usePluginCatalog,
} from "@/components/plugins/use-plugins";
import { useStructuralValue } from "@/hooks/use-structural-value";
import { canEditAttribute, isVisibleAttribute } from "@/lib/attribute-types";

import { ActiveRuns } from "./active-runs";
import { groupCellUpdates, useGridFields, useReferenceLabels } from "./grid-fields";
import { buildRecordColumns, LEADING_COLUMN_IDS } from "./record-columns";
import { RecordsGridProvider } from "./records-context";
import type { RecordsGridContextValue } from "./records-context";
import { countLabel, RecordsEmptyState, RecordsHeader } from "./records-header";
import { SearchBox } from "./search-box";
import { useColumnMenu } from "./use-column-menu";
import { useRecordList } from "./use-record-list";
import { useViewDraft } from "./use-view-draft";
import { ViewTabs } from "./view-tabs";

const LAYOUT_OPTIONS = { leadingColumnIds: LEADING_COLUMN_IDS };
const MAX_PASTE_ROWS = 50;
const NO_FILTER: FilterGroup = { conditions: [], join: "and" };

/** Measures an element's height so the grid can fill whatever space the page leaves it. */
const useElementHeight = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(480);
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setHeight(Math.max(240, Math.floor(entry.contentRect.height)));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { height, ref };
};

/** A grid layout change, folded back into the view's columns. */
const withLayout = <K extends keyof GridColumnLayout>(
  config: ViewConfig,
  key: K,
  updater: Updater<GridColumnLayout[K]>,
  attributeIds: string[],
): ViewConfig => {
  const current = getGridColumnLayout(config.columns, LAYOUT_OPTIONS);
  const next = { ...current, [key]: functionalUpdate(updater, current[key]) };
  return { ...config, columns: getViewColumns(next, attributeIds) };
};

const deleteNoun = (object: CrmObject, count: number) =>
  `${count} ${(count === 1 ? object.labelSingular : object.labelPlural).toLowerCase()}`;

interface ObjectRecordsProps {
  objectsById: ReadonlyMap<string, CrmObject>;
  onRenamingViewChange: (viewId: string | null) => void;
  onSelectView: (viewId: string) => void;
  /** The view whose tab is in rename mode (kept by the page across view switches). */
  renamingViewId: string | null;
  schema: ObjectWithSchema;
  view: View | null;
}

/**
 * One object's records through one saved view: the header, view tabs, toolbar (search, filter,
 * sort, row height, columns, plugin actions, runs) and the editable grid. Mount it per view
 * (`key={view.id}`); every layout, filter and sort change auto-saves to the view.
 */
export const ObjectRecords = ({
  objectsById,
  onRenamingViewChange,
  onSelectView,
  renamingViewId,
  schema,
  view,
}: ObjectRecordsProps) => {
  const { object } = schema;
  const attributes = useStructuralValue(schema.attributes.filter(isVisibleAttribute));
  const attributesById = useMemo(
    () => new Map(attributes.map((attribute) => [attribute.id, attribute])),
    [attributes],
  );
  const attributeIds = useMemo(() => attributes.map((attribute) => attribute.id), [attributes]);
  const { config, pruneAttribute, update } = useViewDraft(view);
  // Search is this viewer's lookup: sent with the list, never saved into the shared view.
  const [searchText, setSearchText] = useState("");
  const { fieldTypeInfo, plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const runner = useActionRunner(object);
  const [editing, setEditing] = useState<{ attribute: Attribute | null } | null>(null);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const { height, ref: gridAreaRef } = useElementHeight();
  const { filterFields, sortFields } = useGridFields(attributes, fieldTypeInfo);

  const activeFilter = useMemo(() => getActiveFilterGroup(config.filter), [config.filter]);
  const search = searchText.trim();
  const filtered = activeFilter.conditions.length > 0 || search !== "";
  const list = useRecordList({
    filter: activeFilter,
    object: object.id,
    search,
    sorts: config.sorts,
  });
  const references = useReferenceLabels(list.referenceLabels);

  const selectedRecordIds = useMemo(() => Object.keys(rowSelection), [rowSelection]);
  useSetPageContext({
    objectId: object.id,
    objectSlug: object.slug,
    selectedRecordIds,
    viewId: view?.id ?? null,
  });

  const { run: runAction } = runner;
  const runCell = useCallback(
    (attribute: Attribute, recordId: string) => {
      const cellAction = fieldTypeInfo(attribute.type)?.cellAction;
      const [pluginId] = attribute.type.split("/");
      const action = actions.find(
        (candidate) => candidate.id === cellAction && candidate.pluginId === pluginId,
      );
      return action
        ? () =>
            runAction(action, {
              attributeId: attribute.id,
              object: object.id,
              recordIds: [recordId],
            })
        : null;
    },
    [actions, fieldTypeInfo, object.id, runAction],
  );

  const gridContext = useMemo<RecordsGridContextValue>(
    () => ({
      object,
      objectsById,
      referenceLabels: references.labels,
      rememberLabel: references.remember,
      runCell,
    }),
    [object, objectsById, references.labels, references.remember, runCell],
  );

  const openFieldEditor = useCallback(
    (attribute: Attribute | null) => setEditing({ attribute }),
    [],
  );
  const columns = useMemo(
    () =>
      buildRecordColumns({
        attributes,
        object,
        onAddField: object.primaryKey === null ? null : () => openFieldEditor(null),
        pluginTypeInfo: fieldTypeInfo,
      }),
    [attributes, fieldTypeInfo, object, openFieldEditor],
  );
  const runColumnAction = useCallback(
    (action: PluginActionInfo, attribute: Attribute) =>
      runAction(action, { attributeId: attribute.id, object: object.id }),
    [object.id, runAction],
  );
  const renderColumnMenuItems = useColumnMenu({
    actions,
    attributesById,
    object,
    onEditField: openFieldEditor,
    onFieldDeleted: pruneAttribute,
    onRunAction: runColumnAction,
  });

  const layout = useMemo(
    () => getGridColumnLayout(config.columns, LAYOUT_OPTIONS),
    [config.columns],
  );
  const sorting = useMemo(() => getSortingState(config.sorts), [config.sorts]);
  const changeConfig = (patch: Partial<ViewConfig>) =>
    update((previous) => ({ ...previous, ...patch }));

  const createRecord = list.create;
  const canInsert = object.canInsert && object.primaryKey !== null;
  const focusColumnId =
    object.labelAttributeId ??
    attributes.find((attribute) => canEditAttribute(attribute, object))?.id;
  const addRecord = async () => {
    const {
      records: [record],
    } = await createRecord.mutateAsync({ object: object.id, records: [{ values: {} }] });
    return record ? { columnId: focusColumnId, rowId: record.id } : null;
  };

  const confirmDelete = (recordIds: string[]) =>
    alertDialog.open(`Delete ${deleteNoun(object, recordIds.length)}?`, {
      action: {
        label: "Delete",
        onClick: async () => {
          await list.remove.mutateAsync({ object: object.id, recordIds });
          setRowSelection({});
        },
      },
      cancel: { label: "Cancel" },
      description:
        object.origin === "managed"
          ? "They're removed from your workspace database. This can't be undone."
          : "They're deleted from your connected database. This can't be undone.",
    });

  const grid = useDataGrid<RecordRow>({
    columns,
    data: list.rows,
    enablePaste: true,
    getRowId: (row) => row.id,
    manualSorting: true,
    onCellsUpdate: (updates) => list.updateMany.mutate(groupCellUpdates(updates, attributesById)),
    onColumnOrderChange: (updater) =>
      update((previous) => withLayout(previous, "columnOrder", updater, attributeIds)),
    onColumnPinningChange: (updater) =>
      update((previous) => withLayout(previous, "columnPinning", updater, attributeIds)),
    onColumnSizingChange: (updater) =>
      update((previous) => withLayout(previous, "columnSizing", updater, attributeIds)),
    onColumnVisibilityChange: (updater) =>
      update((previous) => withLayout(previous, "columnVisibility", updater, attributeIds)),
    onRowAdd: canInsert ? addRecord : undefined,
    onRowHeightChange: (updater) =>
      update((previous) => ({
        ...previous,
        rowHeight: functionalUpdate(updater, previous.rowHeight),
      })),
    onRowSelectionChange: setRowSelection,
    onRowsAdd: canInsert
      ? async (count) => {
          await createRecord.mutateAsync({
            object: object.id,
            records: Array.from({ length: Math.min(count, MAX_PASTE_ROWS) }, () => ({
              values: {},
            })),
          });
        }
      : undefined,
    onRowsDelete: object.canDelete ? confirmDelete : undefined,
    onSortingChange: (updater) =>
      update((previous) => ({
        ...previous,
        sorts: getSortItems(functionalUpdate(updater, getSortingState(previous.sorts))),
      })),
    readOnly: object.primaryKey === null,
    state: { ...layout, rowHeight: config.rowHeight, rowSelection, sorting },
  });

  const recordActions = actions.filter(
    (action) =>
      action.target === "records" &&
      actionAppliesTo(
        action,
        attributes.map((attribute) => attribute.type),
      ),
  );
  const runOnSelection = (action: PluginActionInfo) =>
    runAction(action, { object: object.id, recordIds: grid.table.getSelectedRowIds() });

  return (
    <RecordsGridProvider value={gridContext}>
      <RecordsHeader
        object={object}
        count={countLabel(list.total, filtered)}
        objectActions={actions.filter((action) => action.target === "object")}
        onRunAction={(action) => runAction(action, { object: object.id })}
        onAddRecord={canInsert ? () => grid.onRowAdd?.() : null}
        adding={createRecord.isPending}
      />
      <div className="flex shrink-0 items-center border-b px-4 py-1.5">
        <ViewTabs
          views={schema.views}
          activeViewId={view?.id ?? null}
          currentConfig={config}
          objectId={object.id}
          onSelect={onSelectView}
          renamingId={renamingViewId}
          onRenamingChange={onRenamingViewChange}
        />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
        <SearchBox
          value={searchText}
          placeholder={`Search ${object.labelPlural.toLowerCase()}`}
          onChange={setSearchText}
        />
        <DataGridFilterMenu
          fields={filterFields}
          value={config.filter}
          onChange={(filter) => changeConfig({ filter })}
        />
        <DataGridSortMenu
          fields={sortFields}
          value={config.sorts}
          onChange={(sorts) => changeConfig({ sorts })}
        />
        <DataGridRowHeightMenu table={grid.table} />
        <DataGridViewMenu table={grid.table} />
        <div className="ms-auto flex items-center gap-2">
          <PluginSetupNotice plugins={pluginsNeedingSetup(plugins, attributes, object)} />
          <ActiveRuns objectId={object.id} />
          <DataGridRowCount
            table={grid.table}
            total={list.total?.count}
            isTotalEstimate={list.total?.exact === false}
            noun={{
              one: object.labelSingular.toLowerCase(),
              other: object.labelPlural.toLowerCase(),
            }}
            className="hidden text-xs sm:block"
          />
        </div>
      </div>
      <div ref={gridAreaRef} className="min-h-0 flex-1 px-4 pb-4">
        <DataGrid
          {...grid}
          height={height}
          isLoading={list.query.isPending}
          isLoadingMore={list.query.isFetchingNextPage}
          onEndReached={list.query.hasNextPage ? list.query.fetchNextPage : undefined}
          renderColumnMenuItems={renderColumnMenuItems}
          emptyState={
            <RecordsEmptyState
              error={list.query.error}
              filtered={filtered}
              object={object}
              onClearFilters={() => {
                changeConfig({ filter: NO_FILTER });
                setSearchText("");
              }}
            />
          }
          actionBar={
            <DataGridActionBar table={grid.table}>
              {recordActions.map((action) => (
                <ActionBarItem
                  key={`${action.pluginId}:${action.id}`}
                  onClick={() => runOnSelection(action)}
                >
                  <AppIcon name={action.icon} />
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
          }
        />
      </div>
      <FieldEditorSheet
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
          }
        }}
        attribute={editing?.attribute ?? null}
        attributes={schema.attributes}
        object={object}
      />
      {runner.dialog}
    </RecordsGridProvider>
  );
};
