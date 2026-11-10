// Each type's options live under `options[type]`, so a view switched to another type and back gets
// its options again. Configs are sanitized against the object's attributes on every read and write.
// A view of a type this build doesn't know, or whose plugin is off, still reads (as a table) and
// renames, but views of it can't be made or switched to.
import type { ConfigActivityBody, ViewFields } from "@repo/contract/activity/activity-schema";
import { eligibleAttributes, resolveAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
import { activeFilterGroup } from "@repo/contract/crm/filter-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import {
  columnPath,
  columnValueOf,
  optionsPath,
  viewFieldsOf,
  viewOf,
} from "@repo/contract/crm/view-layer";
import type {
  CreateViewInput,
  ReorderViewsInput,
  SaveViewForEveryoneInput,
  UpdateViewInput,
  View,
  ViewColumn,
  ViewConfig,
  ViewRefInput,
  ViewSharedConfig,
  ViewTypeState,
} from "@repo/contract/crm/view-schema";
import {
  emptyViewConfig,
  sanitizeViewConfig,
  viewSharedConfigSchema,
} from "@repo/contract/crm/view-schema";
import type {
  Audience,
  LayerChange,
  LayerDelta,
  LayerFields,
  Layers,
  LayerTarget,
  LayerValues,
} from "@repo/contract/layer/layer-schema";
import {
  keyOf,
  liveMine,
  promote,
  resolveFields,
  withEveryone,
  withMine,
} from "@repo/contract/layer/layers";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, eq, inArray, max, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, view } from "@repo/db/drizzle-schema";
import { organization, user } from "@repo/db/drizzle-schema-auth";

import { enabledPluginIds } from "../plugins/installation-store";
import { getPluginRegistry, registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import type { NewActivity } from "./activity-log";
import { logConfigActivity } from "./activity-log";
import { attributeRefRefusal, fieldKind } from "./attribute-refs";
import { isSortable } from "./capabilities";
import { mergeConfigPatch } from "./config-patch";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, ObjectRow, ViewRow } from "./dto";
import { toView } from "./dto";
import {
  badRequest,
  conflict,
  firstIssueText,
  listChanged,
  notFound,
  parseOrBadRequest,
} from "./errors";
import {
  insertEveryoneLayer,
  readLayers,
  readViewLayers,
  restoreViewLayers,
  viewLayersOf,
  writeLayers,
  writeLayersIn,
} from "./layers";
import {
  loadAttributeRows,
  nameList,
  requireObjectRow,
  resolveAttribute,
  slugList,
} from "./metadata";
import type { RegisteredViewType } from "./view-types";

type Viewer = Pick<WorkspaceContext, "organizationId" | "userId">;

const viewTarget = (viewId: string): LayerTarget => ({ kind: "view", viewId });

/** A condition without its value is no condition: a view stores and shows only what filters. */
const sanitized = (config: ViewConfig, attributes: readonly AttributeRow[]): ViewConfig => {
  const kept = sanitizeViewConfig(config, attributes, {
    filterVariantOf: (row) => registeredFieldType(row.type)?.filterVariant,
    isSortable,
    viewTypeOf: (type) => getPluginRegistry().viewTypes.get(type),
  });
  return { ...kept, filter: activeFilterGroup(kept.filter) };
};

const sharedOf = ({ columns, filter, rowHeight, sorts }: ViewConfig): ViewSharedConfig => ({
  columns,
  filter,
  rowHeight,
  sorts,
});

const withAttributeIds = (
  object: Pick<ObjectRow, "labelPlural">,
  attributes: readonly AttributeRow[],
  config: ViewSharedConfig,
): ViewSharedConfig => {
  const idOf = (ref: string) => resolveAttribute(object.labelPlural, attributes, ref).id;
  const columnIds = new Set<string>();
  return {
    ...config,
    columns: config.columns.map((column) => {
      const attributeId = idOf(column.attributeId);
      if (columnIds.has(attributeId)) {
        throw badRequest("Each attribute can appear in a view once.");
      }
      columnIds.add(attributeId);
      return { ...column, attributeId };
    }),
    filter: {
      conditions: config.filter.conditions.map((condition) => ({
        ...condition,
        attributeId: idOf(condition.attributeId),
      })),
      join: config.filter.join,
    },
    sorts: config.sorts.map((sort) => ({ ...sort, attributeId: idOf(sort.attributeId) })),
  };
};

const resolvedView = (layers: Layers, attributes: readonly AttributeRow[]) => {
  const { fields, mine } = resolveFields(layers);
  const { config, type } = viewOf(fields);
  return { config: sanitized(config, attributes), mine, type };
};
type ResolvedView = ReturnType<typeof resolvedView>;

const everyonesView = (everyone: LayerFields, attributes: readonly AttributeRow[]) =>
  resolvedView({ everyone, me: {} }, attributes);

/** Whether plugins are on is read once, and only when a view of a non-core type asks. */
const viewTypeStates = (organizationId: string) => {
  const registry = getPluginRegistry();
  let enabled: Promise<ReadonlySet<string>> | null = null;
  return async (type: string): Promise<ViewTypeState> => {
    const viewType = registry.viewTypes.get(type);
    if (!viewType) {
      return "unknown";
    }
    if (viewType.tier === "core") {
      return "available";
    }
    enabled ??= enabledPluginIds(organizationId, registry);
    const on = await enabled;
    return on.has(viewType.pluginId) ? "available" : "plugin_off";
  };
};

const toViewsOf = async (
  executor: DbExecutor,
  viewer: Viewer,
  rows: readonly ViewRow[],
  attributesOf: (row: ViewRow) => readonly AttributeRow[],
): Promise<View[]> => {
  const stateOf = viewTypeStates(viewer.organizationId);
  const layers = await readViewLayers(
    executor,
    viewer,
    rows.map((row) => row.id),
  );
  return Promise.all(
    rows.map(async (row) => {
      const resolved = resolvedView(
        layers.get(row.id) ?? { everyone: {}, me: {} },
        attributesOf(row),
      );
      return toView(row, resolved, await stateOf(resolved.type));
    }),
  );
};

export const loadViewRows = (
  executor: DbExecutor,
  organizationId: string,
  objectIds: readonly string[],
) =>
  executor
    .select()
    .from(view)
    .where(and(eq(view.organizationId, organizationId), inArray(view.objectId, objectIds)))
    .orderBy(asc(view.position), asc(view.createdAt));

export const listViewsByObject = async (
  executor: DbExecutor,
  viewer: Viewer,
  attributesByObject: ReadonlyMap<string, readonly AttributeRow[]>,
) => {
  const byObject = new Map<string, View[]>([...attributesByObject.keys()].map((id) => [id, []]));
  if (byObject.size === 0) {
    return byObject;
  }
  const rows = await loadViewRows(executor, viewer.organizationId, [...byObject.keys()]);
  const views = await toViewsOf(
    executor,
    viewer,
    rows,
    (row) => attributesByObject.get(row.objectId) ?? [],
  );
  for (const listed of views) {
    byObject.get(listed.objectId)?.push(listed);
  }
  return byObject;
};

export const toViews = (
  executor: DbExecutor,
  viewer: Viewer,
  rows: readonly ViewRow[],
  attributes: readonly AttributeRow[],
) => toViewsOf(executor, viewer, rows, () => attributes);

const nextPosition = async (executor: DbExecutor, organizationId: string, objectId: string) => {
  const [row] = await executor
    .select({ position: max(view.position) })
    .from(view)
    .where(and(eq(view.organizationId, organizationId), eq(view.objectId, objectId)));
  return (row?.position ?? -1) + 1;
};

const requireViewType = (type: string): RegisteredViewType => {
  const registry = getPluginRegistry();
  const viewType = registry.viewTypes.get(type);
  if (!viewType) {
    throw badRequest(
      `There is no view type "${type}". The view types: ${[...registry.viewTypes.keys()].join(", ")}.`,
    );
  }
  return viewType;
};

const assertViewTypeOn = async (
  executor: DbExecutor,
  organizationId: string,
  viewType: RegisteredViewType,
) => {
  if (viewType.tier === "core") {
    return;
  }
  const enabled = await enabledPluginIds(organizationId, getPluginRegistry(), executor);
  if (!enabled.has(viewType.pluginId)) {
    const kind = viewType.declaration.title.toLowerCase();
    throw badRequest(
      `Turn on the ${viewType.pluginName} plugin (Settings → Plugins) to make ${kind}s.`,
    );
  }
};

const resolveViewOptions = (
  object: Pick<ObjectRow, "labelPlural">,
  attributes: readonly AttributeRow[],
  viewType: RegisteredViewType,
  options: JsonObject,
): JsonObject => {
  const { declaration } = viewType;
  const resolved = resolveAttributeRefs(options, viewType.attributeRefs, attributes);
  if (!resolved.ok) {
    const field = viewType.attributeRefs.get(resolved.key);
    throw badRequest(attributeRefRefusal(resolved, field, object.labelPlural));
  }
  for (const [key, field] of viewType.attributeRefs) {
    const required = !declaration.options.shape[key]?.safeParse().success;
    if (required && resolved.options[key] === undefined) {
      const eligible = eligibleAttributes(field.types, attributes);
      throw badRequest(
        eligible.length === 0
          ? `${object.labelPlural} has no ${fieldKind(field.types)} for ${key}: add one first.`
          : `A ${declaration.title} needs ${key}: one of ${object.labelPlural}' ${fieldKind(field.types)}s (${slugList(eligible)}).`,
      );
    }
  }
  const parsed = declaration.options.safeParse(resolved.options);
  if (!parsed.success) {
    throw badRequest(`${declaration.title} options: ${firstIssueText(parsed.error)}`);
  }
  return jsonObjectSchema.parse(parsed.data);
};

/** An empty entry isn't stored: it reads the same. */
const withTypeOptions = (
  options: ViewConfig["options"],
  type: string,
  typeOptions: JsonObject,
): ViewConfig["options"] => {
  const { [type]: _replaced, ...others } = options;
  return Object.keys(typeOptions).length === 0 ? others : { ...others, [type]: typeOptions };
};

interface InsertViewOptions {
  attributes: readonly AttributeRow[];
  createdBy: string | null;
  object: Pick<ObjectRow, "id" | "labelPlural">;
  organizationId: string;
}

export type ViewFromInput = Pick<CreateViewInput, "config" | "name" | "options" | "type">;

/** Whether the type's plugin is on is the caller's to check. */
export const insertViewFromInput = async (
  executor: DbExecutor,
  options: InsertViewOptions,
  input: ViewFromInput,
) => {
  const { attributes, object, organizationId } = options;
  const viewType = requireViewType(input.type);
  const shared = withAttributeIds(object, attributes, input.config ?? sharedOf(emptyViewConfig()));
  const typeOptions = resolveViewOptions(object, attributes, viewType, input.options ?? {});
  const config = sanitized(
    { ...shared, options: withTypeOptions({}, viewType.id, typeOptions) },
    attributes,
  );
  const [row] = await executor
    .insert(view)
    .values({
      createdBy: options.createdBy,
      name: input.name,
      objectId: object.id,
      organizationId,
      position: await nextPosition(executor, organizationId, object.id),
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the view returned no row.");
  }
  await insertEveryoneLayer(
    executor,
    organizationId,
    viewTarget(row.id),
    viewFieldsOf({ config, type: viewType.id }),
  );
  return { config, row, type: viewType.id };
};

export const insertDefaultView = async (
  executor: DbExecutor,
  options: {
    createdBy: string | null;
    labelPlural: string;
    objectId: string;
    organizationId: string;
  },
) => {
  const [row] = await executor
    .insert(view)
    .values({
      createdBy: options.createdBy,
      name: `All ${options.labelPlural.toLowerCase()}`,
      objectId: options.objectId,
      organizationId: options.organizationId,
      position: await nextPosition(executor, options.organizationId, options.objectId),
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the view returned no row.");
  }
  return row;
};

const requireViewRow = async (organizationId: string, id: string) => {
  const [row] = await db
    .select()
    .from(view)
    .where(and(eq(view.organizationId, organizationId), eq(view.id, id)));
  if (!row) {
    throw notFound("No such view in this workspace.");
  }
  return row;
};

const findViewRow = (
  object: Pick<ObjectRow, "labelPlural">,
  rows: readonly ViewRow[],
  ref: string,
) => {
  const byId = rows.find((row) => row.id === ref);
  if (byId) {
    return byId;
  }
  const key = nameKey(ref);
  const named = rows.filter((row) => nameKey(row.name) === key);
  const [only] = named;
  if (only && named.length === 1) {
    return only;
  }
  if (named.length > 1) {
    throw badRequest(
      `${named.length} views of ${object.labelPlural} are named "${ref}": name it by id (${named.map((row) => row.id).join(", ")}).`,
    );
  }
  return null;
};

const noSuchView = (
  object: Pick<ObjectRow, "labelPlural">,
  rows: readonly ViewRow[],
  ref: string,
) =>
  notFound(
    `${object.labelPlural} has no view "${ref}". Its views: ${nameList(rows.map((row) => row.name))}.`,
  );

const requireViewIn = (
  object: Pick<ObjectRow, "labelPlural">,
  rows: readonly ViewRow[],
  ref: string,
) => {
  const row = findViewRow(object, rows, ref);
  if (!row) {
    throw noSuchView(object, rows, ref);
  }
  return row;
};

/** A view to change, with the attributes its change resolves against. */
const resolveViewRow = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, ref.object);
  const [rows, attributes] = await Promise.all([
    loadViewRows(db, workspace.organizationId, [object.id]),
    loadAttributeRows(db, workspace.organizationId, object.id),
  ]);
  return { attributes, object, row: requireViewIn(object, rows, ref.view) };
};

// Parents only, and first. The workspace's row `FOR KEY SHARE`, so its delete waits here before its
// cascade holds a child; the object's row `FOR NO KEY UPDATE`, as `deleteObject` orders writers.
const lockObjectViews = async (tx: DbExecutor, organizationId: string, objectId: string) => {
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .for("key share");
  await tx
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.id, objectId)))
    .for("no key update");
  return loadViewRows(tx, organizationId, [objectId]);
};

const toViewOf = async (organizationId: string, row: ViewRow, resolved: ResolvedView) =>
  toView(row, resolved, await viewTypeStates(organizationId)(resolved.type));

const logViewActivity = (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  objectId: string,
  body: NewActivity<ConfigActivityBody>["body"],
  revertsId?: string,
) => logConfigActivity(tx, workspace, [{ body, objectId, recordId: null, revertsId }]);

export const createView = async (workspace: WorkspaceContext, input: CreateViewInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  await assertViewTypeOn(db, workspace.organizationId, requireViewType(input.type));
  const attributes = await loadAttributeRows(db, workspace.organizationId, object.id);
  const { activityIds, config, row, type } = await db.transaction(async (tx) => {
    const inserted = await insertViewFromInput(
      tx,
      {
        attributes,
        createdBy: workspace.userId,
        object,
        organizationId: workspace.organizationId,
      },
      input,
    );
    const logged = await logViewActivity(tx, workspace, object.id, {
      kind: "view_created",
      name: inserted.row.name,
      viewId: inserted.row.id,
    });
    return { ...inserted, activityIds: logged };
  });
  return { activityIds, view: toView(row, { config, mine: [], type }, "available") };
};

const pathsOf = (
  paths: true | readonly string[],
  fields: LayerFields,
  object: Pick<ObjectRow, "labelPlural">,
  attributes: readonly AttributeRow[],
): string[] =>
  paths === true
    ? Object.keys(fields)
    : paths.map((path) => {
        const column = keyOf(path, "column");
        return column === null
          ? path
          : columnPath(resolveAttribute(object.labelPlural, attributes, column).id);
      });

/** Without the layer is what a path reset there reads. */
interface LayerWrite {
  below: ResolvedView;
  resolveWith: (change: LayerChange) => ResolvedView;
}

interface ViewLayerChange {
  reset: string[];
  set: LayerValues;
}

const columnsById = (columns: readonly ViewColumn[]) =>
  new Map(columns.map((column) => [column.attributeId, column]));

/** Whether two columns show the same: one absent shows visible, unpinned, at its natural width. */
const sameColumn = (a: ViewColumn | undefined, b: ViewColumn | undefined) =>
  (a?.hidden ?? false) === (b?.hidden ?? false) && a?.pinned === b?.pinned && a?.width === b?.width;

/** Hidden attributes don't show, so their place doesn't count. */
const shownOrder = (columns: readonly ViewColumn[], attributes: readonly AttributeRow[]) => {
  const shown = attributes.filter(isVisibleAttribute).map((row) => row.id);
  const isShown = new Set(shown);
  const listed = new Set(
    columns.map((column) => column.attributeId).filter((id) => isShown.has(id)),
  );
  return [...listed, ...shown.filter((id) => !listed.has(id))].join(" ");
};

// Only a column that would show otherwise changes, so a person's width on one column outlasts
// everyone's later change to another.
const columnsChange = (
  attributes: readonly AttributeRow[],
  write: LayerWrite,
  current: ResolvedView,
  columns: readonly ViewColumn[],
): ViewLayerChange => {
  const asked = columnsById(columns);
  const shown = columnsById(current.config.columns);
  const below = columnsById(write.below.config.columns);
  const change: ViewLayerChange = { reset: [], set: {} };
  for (const attributeId of new Set([...asked.keys(), ...shown.keys()])) {
    const column = asked.get(attributeId) ?? { attributeId, hidden: false };
    if (sameColumn(column, shown.get(attributeId))) {
      continue;
    }
    if (sameColumn(column, below.get(attributeId))) {
      change.reset.push(columnPath(attributeId));
    } else {
      change.set[columnPath(attributeId)] = columnValueOf(column);
    }
  }
  const order = shownOrder(columns, attributes);
  const showsInOrder = (candidate: LayerChange) =>
    shownOrder(write.resolveWith(candidate).config.columns, attributes) === order;
  if (showsInOrder(change)) {
    return change;
  }
  const inherited = { ...change, reset: [...change.reset, "columnOrder"] };
  if (showsInOrder(inherited)) {
    return inherited;
  }
  return {
    ...change,
    set: { ...change.set, columnOrder: columns.map((column) => column.attributeId) },
  };
};

const viewChange = (
  object: Pick<ObjectRow, "labelPlural">,
  attributes: readonly AttributeRow[],
  write: LayerWrite,
  change: Pick<UpdateViewInput, "config" | "options" | "type">,
): ViewLayerChange => {
  const current = write.resolveWith({});
  const nextType = change.type ?? current.type;
  const set: LayerValues = {};
  if (change.type !== undefined) {
    set.type = nextType;
  }
  if (nextType !== current.type || change.options !== undefined) {
    const merged = jsonObjectSchema.parse(
      mergeConfigPatch(current.config.options[nextType] ?? {}, change.options ?? {}),
    );
    set[optionsPath(nextType)] = resolveViewOptions(
      object,
      attributes,
      requireViewType(nextType),
      merged,
    );
  }
  if (change.config === undefined) {
    return { reset: [], set };
  }
  const shared = withAttributeIds(
    object,
    attributes,
    parseOrBadRequest(
      viewSharedConfigSchema,
      mergeConfigPatch(sharedOf(current.config), change.config),
      "view config",
    ),
  );
  const next = sanitized({ ...shared, options: current.config.options }, attributes);
  const { columns, filter, rowHeight, sorts } = change.config;
  Object.assign(
    set,
    viewFieldsOf({
      config: {
        ...(filter !== undefined && { filter: next.filter }),
        ...(rowHeight !== undefined && { rowHeight: next.rowHeight }),
        ...(sorts !== undefined && { sorts: next.sorts }),
      },
    }),
  );
  if (columns === undefined) {
    return { reset: [], set };
  }
  const written = columnsChange(attributes, write, current, next.columns);
  return { reset: written.reset, set: { ...set, ...written.set } };
};

const withoutGoneColumns = (
  fields: LayerFields,
  attributes: readonly AttributeRow[],
): LayerFields => {
  const ids = new Set(attributes.map((row) => row.id));
  return Object.fromEntries(
    Object.entries(fields).filter(([path]) => {
      const attributeId = keyOf(path, "column");
      return attributeId === null || ids.has(attributeId);
    }),
  );
};

/** The current type is read only when a type is asked for: most updates don't switch. */
const assertSwitchable = async (
  organizationId: string,
  type: string | undefined,
  currentType: () => Promise<string>,
) => {
  if (type !== undefined && type !== (await currentType())) {
    await assertViewTypeOn(db, organizationId, requireViewType(type));
  }
};

/** A type promoted from someone's own view is checked only once it is promoted. */
const assertTypeWritten = async (
  tx: DbExecutor,
  organizationId: string,
  delta: LayerDelta | undefined,
  type: string,
) => {
  if (
    delta !== undefined &&
    (Object.hasOwn(delta.after, "type") || Object.hasOwn(delta.before, "type"))
  ) {
    await assertViewTypeOn(tx, organizationId, requireViewType(type));
  }
};

// Options are read again only when given or the type changes, so a board whose field was deleted
// can still be changed otherwise.
export const updateView = async (workspace: WorkspaceContext, input: UpdateViewInput) => {
  actingPersonId(workspace);
  const { attributes, object, row } = await resolveViewRow(workspace, input);
  const target = viewTarget(row.id);
  await assertSwitchable(
    workspace.organizationId,
    input.type,
    async () => resolvedView(await readLayers(db, workspace, target), attributes).type,
  );
  const { activityIds, after } = await writeLayers(workspace, target, ["me"], (layers) => {
    const reset =
      input.reset === undefined ? [] : pathsOf(input.reset, liveMine(layers), object, attributes);
    const cleared = { ...layers, me: withMine(layers, { reset }) };
    const write: LayerWrite = {
      below: everyonesView(layers.everyone, attributes),
      resolveWith: (change) =>
        resolvedView({ ...cleared, me: withMine(cleared, change) }, attributes),
    };
    const change = viewChange(object, attributes, write, input);
    return { ...cleared, me: withoutGoneColumns(withMine(cleared, change), attributes) };
  });
  return {
    activityIds,
    view: await toViewOf(workspace.organizationId, row, resolvedView(after, attributes)),
  };
};

export const saveViewForEveryone = async (
  workspace: WorkspaceContext,
  input: SaveViewForEveryoneInput,
) => {
  const { attributes, object, row } = await resolveViewRow(workspace, input);
  const target = viewTarget(row.id);
  await assertSwitchable(workspace.organizationId, input.type, async () => {
    const { everyone } = await readLayers(db, workspace, target);
    return everyonesView(everyone, attributes).type;
  });
  const writes: Audience[] =
    input.promote !== undefined && workspace.userId !== null ? ["everyone", "me"] : ["everyone"];
  const { activityIds, after, renamed } = await db.transaction(async (tx) => {
    const written = await writeLayersIn(tx, workspace, target, writes, (layers) => {
      const promoted =
        input.promote === undefined
          ? layers
          : promote(
              layers,
              input.promote === true
                ? undefined
                : pathsOf(input.promote, liveMine(layers), object, attributes),
            );
      const reset =
        input.reset === undefined
          ? []
          : pathsOf(input.reset, promoted.everyone, object, attributes);
      const cleared = withEveryone(promoted.everyone, { reset });
      const write: LayerWrite = {
        below: everyonesView({}, attributes),
        resolveWith: (change) => everyonesView(withEveryone(cleared, change), attributes),
      };
      const change = viewChange(object, attributes, write, input);
      return {
        everyone: withoutGoneColumns(withEveryone(cleared, change), attributes),
        me: withoutGoneColumns(promoted.me, attributes),
      };
    });
    await assertTypeWritten(
      tx,
      workspace.organizationId,
      written.deltas.everyone,
      everyonesView(written.after.everyone, attributes).type,
    );
    if (input.name === undefined || input.name === row.name) {
      return { activityIds: written.activityIds, after: written.after, renamed: row };
    }
    const [updated] = await tx
      .update(view)
      .set({ name: input.name })
      .where(and(eq(view.organizationId, workspace.organizationId), eq(view.id, row.id)))
      .returning();
    if (!updated) {
      throw notFound("No such view in this workspace.");
    }
    const logged = await logViewActivity(tx, workspace, row.objectId, {
      after: { name: updated.name },
      before: { name: row.name },
      kind: "view_updated",
      viewId: row.id,
    });
    return {
      activityIds: [...written.activityIds, ...logged],
      after: written.after,
      renamed: updated,
    };
  });
  return {
    activityIds,
    view: await toViewOf(workspace.organizationId, renamed, resolvedView(after, attributes)),
  };
};

export const deleteView = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, ref.object);
  const activityIds = await db.transaction(async (tx) => {
    const rows = await lockObjectViews(tx, workspace.organizationId, object.id);
    const row = requireViewIn(object, rows, ref.view);
    if (rows.length <= 1) {
      throw badRequest(
        `${object.labelPlural}' last view can't be deleted: an object always has a view.`,
      );
    }
    const layers = await viewLayersOf(tx, workspace.organizationId, row.id);
    await tx.delete(view).where(eq(view.id, row.id));
    return await logViewActivity(tx, workspace, object.id, {
      kind: "view_deleted",
      layers,
      view: { createdBy: row.createdBy, id: row.id, name: row.name, position: row.position },
    });
  });
  return { activityIds, deleted: true };
};

// A duplicate is the list's own mistake; an unknown or missing view means the list changed since the
// caller read it (`listChanged`).
export const reorderViews = async (workspace: WorkspaceContext, input: ReorderViewsInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  const activityIds = await db.transaction(async (tx) => {
    const rows = await lockObjectViews(tx, workspace.organizationId, object.id);
    const ordered = input.views.map((ref) => {
      const row = findViewRow(object, rows, ref);
      if (!row) {
        throw listChanged(noSuchView(object, rows, ref).message);
      }
      return row;
    });
    const ids = new Set(ordered.map((row) => row.id));
    if (ids.size !== ordered.length) {
      throw badRequest("Name each view once.");
    }
    if (ids.size !== rows.length) {
      throw listChanged(
        `Name every view of ${object.labelPlural} in its new order: ${rows.length} of them, not ${ids.size}.`,
      );
    }
    const positions = ordered.map((row, position) => sql`WHEN ${row.id}::uuid THEN ${position}`);
    await tx
      .update(view)
      .set({ position: sql`(CASE ${view.id} ${sql.join(positions, sql` `)} END)::integer` })
      .where(and(eq(view.organizationId, workspace.organizationId), inArray(view.id, [...ids])));
    return await logConfigActivity(
      tx,
      workspace,
      ordered.flatMap((row, position) =>
        row.position === position
          ? []
          : [
              {
                body: {
                  after: { position },
                  before: { position: row.position },
                  kind: "view_updated",
                  viewId: row.id,
                },
                objectId: object.id,
                recordId: null,
              },
            ],
      ),
    );
  });
  return { activityIds, ok: true };
};

const viewFieldsOfRow = (row: ViewRow): Required<ViewFields> => ({
  name: row.name,
  position: row.position,
});

const undoViewUpdate = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  { after, before, viewId }: Extract<ConfigActivityBody, { kind: "view_updated" }>,
) => {
  const rows = await lockObjectViews(tx, workspace.organizationId, objectId);
  const row = rows.find(({ id }) => id === viewId);
  if (!row) {
    throw notFound("That view was deleted since.");
  }
  const now = viewFieldsOfRow(row);
  const restored: ViewFields = {};
  if (after.name !== undefined && before.name !== undefined && now.name === after.name) {
    restored.name = before.name;
  }
  if (
    after.position !== undefined &&
    before.position !== undefined &&
    now.position === after.position
  ) {
    restored.position = before.position;
  }
  if (Object.keys(restored).length === 0) {
    throw conflict("The view changed again since, so there is nothing left to undo.");
  }
  await tx
    .update(view)
    .set(restored)
    .where(and(eq(view.organizationId, workspace.organizationId), eq(view.id, viewId)));
  return await logViewActivity(
    tx,
    workspace,
    objectId,
    {
      after: restored,
      before: {
        ...(restored.name !== undefined && { name: now.name }),
        ...(restored.position !== undefined && { position: now.position }),
      },
      kind: "view_updated",
      viewId,
    },
    entryId,
  );
};

/** Only the layers of people still in the workspace come back. */
const undoViewDelete = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  { layers, view: deleted }: Extract<ConfigActivityBody, { kind: "view_deleted" }>,
) => {
  const rows = await lockObjectViews(tx, workspace.organizationId, objectId);
  if (rows.some(({ id }) => id === deleted.id)) {
    throw conflict("That view is back already.");
  }
  const [creator] =
    deleted.createdBy === null
      ? []
      : await tx.select({ id: user.id }).from(user).where(eq(user.id, deleted.createdBy));
  await tx.insert(view).values({
    createdBy: creator?.id ?? null,
    id: deleted.id,
    name: deleted.name,
    objectId,
    organizationId: workspace.organizationId,
    position: deleted.position,
  });
  await restoreViewLayers(tx, workspace.organizationId, deleted.id, layers);
  return await logViewActivity(
    tx,
    workspace,
    objectId,
    { kind: "view_created", name: deleted.name, viewId: deleted.id },
    entryId,
  );
};

export interface ViewChangeEntry {
  body: Extract<ConfigActivityBody, { kind: "view_deleted" | "view_updated" }>;
  id: string;
  objectId: string;
}

export const undoViewChange = (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  { body, id, objectId }: ViewChangeEntry,
) =>
  body.kind === "view_updated"
    ? undoViewUpdate(tx, workspace, id, objectId, body)
    : undoViewDelete(tx, workspace, id, objectId, body);

export const viewConfigFor = async (
  workspace: WorkspaceContext,
  viewId: string,
  objectId: string,
  attributes: readonly AttributeRow[],
) => {
  const [row, layers] = await Promise.all([
    requireViewRow(workspace.organizationId, viewId),
    readLayers(db, workspace, viewTarget(viewId)),
  ]);
  if (row.objectId !== objectId) {
    throw badRequest("That view belongs to another object.");
  }
  return resolvedView(layers, attributes).config;
};
