"use client";

import { createContext, use, useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { View } from "@repo/contract/crm/view-schema";
import { TABLE_VIEW_TYPE } from "@repo/contract/crm/view-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { getActiveFilterGroup } from "@repo/datagrid/lib/filter-utils";
import { useMayCall } from "@repo/plugin-sdk/app";
import type {
  HostViewTypeProps,
  ViewHeaderProps as ViewTypeHeaderProps,
  ViewQuery,
} from "@repo/plugin-sdk/contributions/view-types";
import { useSetPageContext } from "@/components/app/page-context";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AddFieldSheet, FieldEditorSheet } from "@/components/fields/field-editor-sheet";
import { pluginsNeedingSetup } from "@/components/plugins/plugins-needing-setup";
import { actionAppliesTo } from "@/components/plugins/use-plugins";
import { ContributionBoundary } from "@/plugins/contribution-boundary";
import type { ClientViewType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

import { groupCellUpdates, useGridFields } from "./grid-fields";
import { ImportDialog } from "./import/import-dialog";
import { buildRecordColumns, LEADING_COLUMN_IDS } from "./record-columns";
import { TableView } from "./table-view";
import { useColumnMenu } from "./use-column-menu";
import { usePluginRunner } from "./use-plugin-runner";
import { useViewCustomization } from "./use-view-customization";
import { useViewLayer } from "./use-view-layer";
import type { TableGrid, ViewFrame } from "./view-frame";
import { useViewFrame, ViewFrameContext } from "./view-frame";
import type { ViewHeaderProps } from "./view-header";
import { ViewHeader } from "./view-header";
import { ViewSwitcher } from "./view-switcher";
import type { ViewToolbarProps } from "./view-toolbar";
import { ViewToolbar } from "./view-toolbar";

/** The viewer's IANA zone, which date filters ("is today", "on 2026-10-25") are meant in. */
const viewerTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The page's header and toolbar, as the bound `Header` and `Toolbar` render them. */
interface Chrome {
  header: Omit<ViewHeaderProps, "add" | "count">;
  toolbar: Omit<ViewToolbarProps, "children">;
}

const ChromeContext = createContext<Chrome | null>(null);

const useChrome = (): Chrome => {
  const chrome = use(ChromeContext);
  if (!chrome) {
    throw new Error("A view's Header and Toolbar render only inside its ObjectView.");
  }
  return chrome;
};

/** The page header and view switcher, with what the view type adds (its count, "Add"). */
const FrameHeader = ({ add, count }: ViewTypeHeaderProps) => (
  <ViewHeader {...useChrome().header} add={add} count={count} />
);

/** The toolbar row, with what the view type adds at its end. */
const FrameToolbar = ({ children }: { children?: ReactNode }) => (
  <ViewToolbar {...useChrome().toolbar}>{children}</ViewToolbar>
);

/** The table, bound to the view type's own props, with a notice above it. */
const OriginalTable = ({ notice }: { notice?: ReactNode }) => (
  <TableView {...useViewFrame().props} notice={notice} />
);

/** A view type's stored options parsed by its schema; null when they don't parse. */
const optionsOf = (viewType: ClientViewType | null, stored: JsonObject | undefined) => {
  if (!viewType) {
    return null;
  }
  const parsed = viewType.declaration.options.safeParse(stored ?? {});
  const json = parsed.success ? jsonObjectSchema.safeParse(parsed.data) : null;
  return json?.success ? json.data : null;
};

/** "Board views are turned off, so this board shows as a table", and for admins a link to turn them on. */
const PluginOffNotice = ({ viewType }: { viewType: ClientViewType }) => {
  const slug = useWorkspaceSlug();
  const mayTurnOn = useMayCall(["plugins", "setEnabled"]);
  const name =
    BUNDLED_MANIFESTS.find((manifest) => manifest.id === viewType.pluginId)?.name ?? "Its plugin";
  return (
    <span>
      {name} {name.endsWith("s") ? "are" : "is"} turned off, so this{" "}
      {viewType.declaration.title.toLowerCase()} shows as a table.{" "}
      {mayTurnOn ? (
        <Link
          href={settingsHref(slug, `plugins/${viewType.pluginId}`)}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          Turn on
        </Link>
      ) : null}
    </span>
  );
};

/** What shows when a view type crashes: the table, saying so. */
const CrashedViewType = ({ error }: { error: Error }) => {
  const { props } = useViewFrame();
  const title = appRegistry.viewType(props.view.type)?.declaration.title.toLowerCase() ?? "view";
  return (
    <TableView
      {...props}
      notice={`The ${title} couldn't be shown (${error.message}); showing the table.`}
    />
  );
};

const renderCrashed = ({ error }: { error: Error }) => <CrashedViewType error={error} />;

/** The view's type, as this bundle and the workspace let it show: else the table, with why. */
const ViewBody = ({
  props,
  viewType,
}: {
  props: HostViewTypeProps;
  viewType: ClientViewType | null;
}) => {
  const { view } = props;
  if (view.typeState === "plugin_off" && viewType) {
    return <TableView {...props} notice={<PluginOffNotice viewType={viewType} />} />;
  }
  if (view.typeState !== "available" || !viewType) {
    return (
      <TableView
        {...props}
        notice={`This view's type (${view.type}) isn't available here, so it shows as a table.`}
      />
    );
  }
  if (viewType.type === TABLE_VIEW_TYPE) {
    return <TableView {...props} />;
  }
  const { Component, declaration } = viewType;
  return (
    <ContributionBoundary id={viewType.type} title={declaration.title} fallback={renderCrashed}>
      <Component {...props} />
    </ContributionBoundary>
  );
};

interface ObjectViewProps {
  objectsById: ReadonlyMap<string, CrmObject>;
  onRenamingViewChange: (viewId: string | null) => void;
  onSelectView: (viewId: string) => void;
  /** The view whose tab is in rename mode (kept by the page across view switches). */
  renamingViewId: string | null;
  schema: ObjectWithSchema;
  view: View;
  /** The object's views the viewer sees, in order. */
  views: readonly View[];
}

/**
 * One object's records through one saved view: the frame every view type renders in. It holds
 * the view's draft (shared config and the type's options, saved as they change), the search, the
 * field settings sheet, the plugin runner and the page context, and renders the view's type with
 * the bound `Header` and `Toolbar` and the table as its `Original`. Which type renders is the
 * server's (`view.typeState`) and this bundle's to say, so the server render and hydration agree;
 * a type that is off, unknown or crashes shows the table, with a notice. Mount it per view and
 * type (`key`): the draft starts from that view.
 */
export const ObjectView = ({
  objectsById,
  onRenamingViewChange,
  onSelectView,
  renamingViewId,
  schema,
  view,
  views,
}: ObjectViewProps) => {
  const { object } = schema;
  const visible = useMemo(() => schema.attributes.filter(isVisibleAttribute), [schema.attributes]);
  const attributesById = useMemo(
    () => new Map(visible.map((attribute) => [attribute.id, attribute])),
    [visible],
  );
  // Sanitized against every attribute (hidden ones too), as the server reads a view.
  const { config, flush, setOptions, update } = useViewLayer(view, schema.attributes);
  const customization = useViewCustomization(view, flush);
  // Search is this viewer's lookup: sent with the list, never saved into the shared view.
  const [searchText, setSearchText] = useState("");
  // Bumped to clear the search box (it keeps its own text while typing).
  const [searchResetKey, setSearchResetKey] = useState(0);
  const runner = usePluginRunner(object);
  const { actions, plugins, run: runAction } = runner;
  const [editing, setEditing] = useState<Attribute | null>(null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const { filterFields, sortFields } = useGridFields(visible);

  useSetPageContext({
    objectId: object.id,
    objectSlug: object.slug,
    page: "object",
    selectedRecordIds: selected,
    viewId: view.id,
  });

  const viewType = appRegistry.viewType(view.type);
  const query = useMemo<ViewQuery>(
    () => ({
      filter: getActiveFilterGroup(config.filter),
      search: searchText.trim(),
      sorts: config.sorts,
      timeZone: viewerTimeZone(),
    }),
    [config.filter, config.sorts, searchText],
  );

  const onEditField = useCallback((attribute: Attribute) => setEditing(attribute), []);
  const [addingField, setAddingField] = useState(false);
  const [importing, setImporting] = useState(false);
  const mayAddField = useMayCall(["schema", "change"]);
  const onAddField = useMemo(
    () => (mayAddField ? () => setAddingField(true) : null),
    [mayAddField],
  );
  const clearSearch = useCallback(() => {
    setSearchText("");
    setSearchResetKey((key) => key + 1);
  }, []);
  const onOptionsChange = useCallback(
    (options: JsonObject) => setOptions(view.type, options),
    [setOptions, view.type],
  );
  const options = useMemo(
    () => optionsOf(viewType, config.options[view.type]),
    [config.options, view.type, viewType],
  );

  const props = useMemo<HostViewTypeProps>(
    () => ({
      Header: FrameHeader,
      Original: OriginalTable,
      Toolbar: FrameToolbar,
      attributes: schema.attributes,
      config,
      object,
      objects: objectsById,
      onConfigChange: update,
      onEditField,
      onOptionsChange,
      onSelectionChange: setSelected,
      options,
      query,
      view,
    }),
    [
      config,
      object,
      objectsById,
      onEditField,
      onOptionsChange,
      options,
      query,
      schema.attributes,
      update,
      view,
    ],
  );

  const columns = useMemo(
    () => buildRecordColumns({ attributes: visible, object, onAddField }),
    [object, onAddField, visible],
  );
  const runColumnAction = useCallback(
    (action: PluginActionInfo, attribute: Attribute) =>
      runAction(action, { attributeId: attribute.id, object: object.id }),
    [object.id, runAction],
  );
  const renderColumnMenuItems = useColumnMenu({
    actions,
    attributesById,
    customization,
    object,
    onEditField,
    onRunAction: runColumnAction,
  });
  const grid = useMemo<TableGrid>(
    () => ({
      columns,
      groupCellUpdates,
      leadingColumnIds: LEADING_COLUMN_IDS,
      recordActions: actions.filter(
        (action) =>
          action.target === "records" &&
          actionAppliesTo(
            action,
            visible.map((attribute) => attribute.type),
          ),
      ),
      renderColumnMenuItems,
    }),
    [actions, columns, renderColumnMenuItems, visible],
  );
  const frame = useMemo<ViewFrame>(
    () => ({ clearSearch, grid, props, runner }),
    [clearSearch, grid, props, runner],
  );

  const chrome = useMemo<Chrome>(
    () => ({
      header: {
        object,
        objectActions: actions.filter((action) => action.target === "object"),
        onImport: object.canInsert && object.primaryKey !== null ? () => setImporting(true) : null,
        onRunAction: (action) => runAction(action, { object: object.id }),
        switcher: (
          <ViewSwitcher
            active={view}
            attributes={schema.attributes}
            config={config}
            flush={flush}
            object={object}
            onRenamingChange={onRenamingViewChange}
            onSelect={onSelectView}
            plugins={plugins}
            renamingId={renamingViewId}
            views={views}
          />
        ),
      },
      toolbar: {
        customization,
        filter: config.filter,
        filterFields,
        onFilterChange: (filter) => update((previous) => ({ ...previous, filter })),
        onSearch: setSearchText,
        onSortsChange: (sorts) => update((previous) => ({ ...previous, sorts })),
        searchPlaceholder: `Search ${object.labelPlural.toLowerCase()}`,
        searchResetKey,
        setupPlugins: pluginsNeedingSetup(plugins, visible, object),
        sortFields,
        sorts: config.sorts,
      },
    }),
    [
      actions,
      config,
      customization,
      filterFields,
      flush,
      object,
      onRenamingViewChange,
      onSelectView,
      plugins,
      renamingViewId,
      runAction,
      schema.attributes,
      searchResetKey,
      sortFields,
      update,
      view,
      views,
      visible,
    ],
  );

  return (
    <ViewFrameContext value={frame}>
      <ChromeContext value={chrome}>
        <ViewBody props={props} viewType={viewType} />
      </ChromeContext>
      <FieldEditorSheet
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
          }
        }}
        attribute={editing}
        attributes={schema.attributes}
        object={object}
      />
      <AddFieldSheet
        open={addingField}
        onOpenChange={setAddingField}
        attributes={schema.attributes}
        object={object}
      />
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        attributes={schema.attributes}
        object={object}
      />
      {runner.dialog}
    </ViewFrameContext>
  );
};
