"use client";

import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";

import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import type { Field } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";
import { activeFilterGroup } from "@repo/contract/filter/filter-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { View } from "@repo/contract/view/view-schema";
import { TABLE_VIEW_TYPE } from "@repo/contract/view/view-schema";
import type { CrmObject, ObjectDetail } from "@repo/contract/object/object-schema";
import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import type {
  HostViewTypeProps,
  ViewHeaderProps as ViewTypeHeaderProps,
  ViewQuery,
} from "@repo/plugin-sdk/contributions/view-types";
import { useSetPageContext } from "@/components/app/page-context";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AddFieldSheet, FieldEditorSheet } from "@/components/fields/field-editor-sheet";
import { actionOfferProblem } from "@repo/contract/action/action-offer";
import { useActionRunner } from "@/plugin-host/action-runner";
import { ContributionBoundary } from "@/plugin-host/contribution-boundary";
import { pluginsNeedingSetup } from "@/plugin-host/plugins-needing-setup";
import type { ClientViewType } from "@/plugin-host/registry";
import { appRegistry } from "@/plugin-host/registry";
import { useObjectActions, usePluginCatalog } from "@/plugin-host/use-plugins";

import { groupCellUpdates, useGridFields } from "./grid-fields";
import { ImportDialog } from "./import/import-dialog";
import { buildRecordColumns } from "./record-columns";
import { TableView } from "./table-view";
import { useColumnMenu } from "./use-column-menu";
import { useViewCustomization } from "./use-view-customization";
import { useViewLayer } from "./use-view-layer";
import { ViewHeader } from "./view-header";
import type { TableGrid, ViewFrame } from "./view-host-context";
import { useViewFrame, ViewFrameContext } from "./view-host-context";
import { ViewSwitcher } from "./view-switcher";
import { ViewToolbar } from "./view-toolbar";

const viewerTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const FrameHeader = ({ add, count }: ViewTypeHeaderProps) => (
  <ViewHeader {...useViewFrame().header} add={add} count={count} />
);

const FrameToolbar = ({ children }: { children?: ReactNode }) => (
  <ViewToolbar {...useViewFrame().toolbar}>{children}</ViewToolbar>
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
  detail: ObjectDetail;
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
  detail,
  view,
  views,
}: ObjectViewProps) => {
  const { object } = detail;
  const visible = useMemo(() => detail.fields.filter(isVisibleField), [detail.fields]);

  const fieldsById = useMemo(() => new Map(visible.map((field) => [field.id, field])), [visible]);

  const { config, discard, flush, saveStatus, setOptions, update } = useViewLayer(
    view,
    detail.fields,
  );

  const customization = useViewCustomization(view, flush);
  const [searchText, setSearchText] = useState("");
  const { plugins } = usePluginCatalog();
  const actions = useObjectActions(object.id);
  const { dialog: actionDialog, run: runAction } = useActionRunner(object);
  const [editing, setEditing] = useState<Field | null>(null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const { filterFields, sortFields } = useGridFields(visible);

  useSetPageContext({
    objectSlug: object.slug,
    page: "object",
    selectedRecordIds: selected,
    viewId: view.id,
  });

  const viewType = appRegistry.viewType(view.type);

  const query = useMemo<ViewQuery>(
    () => ({
      filter: activeFilterGroup(config.filter),
      search: searchText.trim(),
      sorts: config.sorts,
      timeZone: viewerTimeZone(),
    }),
    [config.filter, config.sorts, searchText],
  );

  const onEditField = useCallback((field: Field) => setEditing(field), []);
  const [addingField, setAddingField] = useState(false);
  const [importing, setImporting] = useState(false);
  const mayAddField = useMayCall(["schema", "change"]) && object.takesColumns;

  const onAddField = useMemo(
    () => (mayAddField ? () => setAddingField(true) : null),
    [mayAddField],
  );

  const clearSearch = useCallback(() => setSearchText(""), []);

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
      fields: detail.fields,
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
      detail.fields,
      update,
      view,
    ],
  );

  const columns = useMemo(
    () => buildRecordColumns({ fields: visible, object, onAddField }),
    [object, onAddField, visible],
  );

  const runColumnAction = useCallback(
    (action: PluginActionSummary, field: Field) =>
      runAction(action, { field: field.id, object: object.id }),
    [object.id, runAction],
  );

  const renderColumnMenuItems = useColumnMenu({
    actions,
    fieldsById,
    customization,
    object,
    onEditField,
    onRunAction: runColumnAction,
  });

  const grid = useMemo<TableGrid>(
    () => ({
      fieldsById,
      columns,
      groupCellUpdates,
      recordActions: actions.filter(
        (action) => action.target === "records" && actionOfferProblem(action, { object }) === null,
      ),
      renderColumnMenuItems,
    }),
    [actions, fieldsById, columns, object, renderColumnMenuItems],
  );

  const frame = useMemo<ViewFrame>(
    () => ({
      clearSearch,
      grid,
      header: {
        object,
        objectActions: actions.filter((action) => action.target === "object"),
        onImport: object.writeAccess.create.allowed ? () => setImporting(true) : null,
        onRunAction: (action) => runAction(action, { object: object.id }),
        switcher: (
          <ViewSwitcher
            active={view}
            fields={detail.fields}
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
      props,
      runAction,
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
        search: searchText,
        searchPlaceholder: `Search ${object.labelPlural.toLowerCase()}`,
        setupPlugins: pluginsNeedingSetup(plugins, object),
        sortFields,
        sorts: config.sorts,
      },
    }),
    [
      actions,
      clearSearch,
      config,
      customization,
      discard,
      filterFields,
      flush,
      grid,
      object,
      onRenamingViewChange,
      onSelectView,
      plugins,
      props,
      renamingViewId,
      runAction,
      saveStatus,
      detail.fields,
      searchText,
      sortFields,
      update,
      view,
      views,
    ],
  );

  return (
    <ViewFrameContext value={frame}>
      <ViewBody props={props} viewType={viewType} />
      <FieldEditorSheet
        field={editing}
        onClose={() => setEditing(null)}
        fields={detail.fields}
        object={object}
      />
      <AddFieldSheet
        open={addingField}
        onOpenChange={setAddingField}
        fields={detail.fields}
        object={object}
      />
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        fields={detail.fields}
        object={object}
      />
      {actionDialog}
    </ViewFrameContext>
  );
};
