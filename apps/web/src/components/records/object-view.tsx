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
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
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
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import { useActionRunner } from "@/components/plugins/action-runner";
import { pluginsNeedingSetup } from "@/components/plugins/plugins-needing-setup";
import { useObjectActions, usePluginCatalog } from "@/components/plugins/use-plugins";
import { ContributionBoundary } from "@/plugins/contribution-boundary";
import type { ClientViewType } from "@/plugins/registry";
import { appRegistry } from "@/plugins/registry";

import { groupCellUpdates, useGridFields } from "./grid-fields";
import { ImportDialog } from "./import/import-dialog";
import { buildRecordColumns, LEADING_COLUMN_IDS } from "./record-columns";
import { TableView } from "./table-view";
import { useColumnMenu } from "./use-column-menu";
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

const FrameHeader = ({ add, count }: ViewTypeHeaderProps) => (
  <ViewHeader {...useChrome().header} add={add} count={count} />
);

const FrameToolbar = ({ children }: { children?: ReactNode }) => (
  <ViewToolbar {...useChrome().toolbar}>{children}</ViewToolbar>
);

const OriginalTable = ({ notice }: { notice?: ReactNode }) => (
  <TableView {...useViewFrame().props} notice={notice} />
);

const optionsOf = (viewType: ClientViewType | null, stored: JsonObject | undefined) => {
  if (!viewType) {
    return null;
  }
  const parsed = viewType.declaration.options.safeParse(stored ?? {});
  const json = parsed.success ? jsonObjectSchema.safeParse(parsed.data) : null;
  return json?.success ? json.data : null;
};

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
          href={pluginSettingsHref(slug, viewType.pluginId)}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          Turn on
        </Link>
      ) : null}
    </span>
  );
};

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
  /** Kept by the page across view switches. */
  renamingViewId: string | null;
  schema: ObjectWithSchema;
  view: View;
  views: readonly View[];
}

/**
 * The frame every view type renders in. Which type renders is `view.typeState` and this bundle's
 * to say, so server render and hydration agree; one off, unknown or crashed shows the table. Mount
 * per view and type (`key`): the draft starts from that view.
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
  const { config, discard, flush, saveStatus, setOptions, update } = useViewLayer(
    view,
    schema.attributes,
  );
  const customization = useViewCustomization(view, flush);
  // Search is this viewer's lookup: sent with the list, never saved into the shared view.
  const [searchText, setSearchText] = useState("");
  // Bumped to clear the search box (it keeps its own text while typing).
  const [searchResetKey, setSearchResetKey] = useState(0);
  const { plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const { dialog: actionDialog, run: runAction } = useActionRunner(object);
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
          actionOfferProblem(action, { attributes: visible, object }) === null,
      ),
      renderColumnMenuItems,
    }),
    [actions, columns, object, renderColumnMenuItems, visible],
  );
  const frame = useMemo<ViewFrame>(
    () => ({ clearSearch, grid, props, runAction }),
    [clearSearch, grid, props, runAction],
  );

  const chrome = useMemo<Chrome>(
    () => ({
      header: {
        object,
        objectActions: actions.filter((action) => action.target === "object"),
        onImport: object.writeAccess.insert.allowed ? () => setImporting(true) : null,
        onRunAction: (action) => runAction(action, { object: object.id }),
        switcher: (
          <ViewSwitcher
            active={view}
            attributes={schema.attributes}
            config={config}
            customization={customization}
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
        onDiscardChanges: discard,
        onFilterChange: (filter) => update((previous) => ({ ...previous, filter })),
        onRetrySave: () => {
          void flush();
        },
        onSearch: setSearchText,
        onSortsChange: (sorts) => update((previous) => ({ ...previous, sorts })),
        saveStatus,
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
      discard,
      filterFields,
      flush,
      object,
      onRenamingViewChange,
      onSelectView,
      plugins,
      renamingViewId,
      runAction,
      saveStatus,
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
      {actionDialog}
    </ViewFrameContext>
  );
};
