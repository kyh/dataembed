/**
 * Saved views. A view's row holds its name and place among its object's views; its type (the
 * table, or a plugin's view type such as `kanban/board`) and config are layered (`./layers`,
 * `@repo/contract/crm/view-layer`): everyone's, then each person's own (Just me). Configs name
 * attributes by id (an input may name them by id, slug or label) and keep each type's options
 * under `options[type]`, so a view switched to another type and back gets its options again.
 * Configs are sanitized against the object's attributes on every read and write
 * (`sanitizeViewConfig`): references to deleted attributes are dropped, filters keep only
 * conditions the attribute's current type takes, sorts keep only column-stored attributes, and a
 * type's options lose what names a field gone or retyped. An update's shared config is a patch
 * merged into the view as it resolves; its options merge into the options of its type.
 *
 * Every member sees every view; making, renaming, reordering and deleting one, and changing it for
 * everyone, are owners' and admins'. An object always keeps one view.
 *
 * A view's type may be one this build doesn't know, or whose plugin is off: it still reads (with
 * `typeState` saying so, and the app shows it as a table) and can still be renamed, but views of
 * it can't be made or switched to.
 */
import type { ConfigActivityBody, ViewFields } from "@repo/contract/activity/activity-schema";
import { resolveAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";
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
import { attributeRefRefusal, fieldKind, slugList } from "./attribute-refs";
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
import { loadAttributeRows, requireObjectRow, resolveAttribute } from "./metadata";
import type { RegisteredViewType } from "./view-types";

/** Who reads views: everyone's layers, and the person's own. */
type Viewer = Pick<WorkspaceContext, "organizationId" | "userId">;

const viewTarget = (viewId: string): LayerTarget => ({ kind: "view", viewId });

/** The config as the object's attributes and the registered view types now stand. */
const sanitized = (config: ViewConfig, attributes: readonly AttributeRow[]) =>
  sanitizeViewConfig(config, attributes, {
    filterVariantOf: (row) => registeredFieldType(row.type)?.filterVariant,
    isSortable,
    viewTypeOf: (type) => getPluginRegistry().viewTypes.get(type),
  });

/** The parts every view type shares. */
const sharedOf = ({ columns, filter, rowHeight, sorts }: ViewConfig): ViewSharedConfig => ({
  columns,
  filter,
  rowHeight,
  sorts,
});

/**
 * A shared config as given, its attributes named by id: BAD_REQUEST for a reference that names
 * none of the object's attributes (or several), or a column given twice.
 */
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

/** A view as its layers resolve for the viewer, its config sanitized. */
const resolvedView = (layers: Layers, attributes: readonly AttributeRow[]) => {
  const { fields, mine } = resolveFields(layers);
  const { config, type } = viewOf(fields);
  return { config: sanitized(config, attributes), mine, type };
};
type ResolvedView = ReturnType<typeof resolvedView>;

/** Everyone's view, without anyone's own changes. */
const everyonesView = (everyone: LayerFields, attributes: readonly AttributeRow[]) =>
  resolvedView({ everyone, me: {} }, attributes);

/**
 * How each view type can show in the workspace now: `unknown` when no bundled plugin
 * declares it, `plugin_off` when its plugin is off. Whether plugins are on is read once, and only
 * when a view of a non-core type asks.
 */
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

/** View rows as `viewer` sees them, each resolved and sanitized with its object's attributes. */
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

/** The view rows of these objects, each object's in order (position, then age). */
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

/**
 * Objects' views as `viewer` sees them, each object's in order, by object id (every object of
 * `attributesByObject`, whose attributes sanitize its views' configs, has an entry).
 */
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

/** One object's view rows as `viewer` sees them, each sanitized with its `attributes`. */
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

/** The registered view type `type` names; BAD_REQUEST listing the view types otherwise. */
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

/** BAD_REQUEST unless views of `viewType` can be made here: its plugin is on. */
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

/**
 * A view type's options as stored: attribute references by id (named by id, slug or label), then
 * parsed with the type's options schema (its defaults applied). BAD_REQUEST naming the fields a
 * reference may name, or what the options lack.
 */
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
      const eligible = attributes.filter(
        (row) => field.types.length === 0 || field.types.includes(row.type),
      );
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

/** `options` with `type`'s entry set: an empty one isn't stored (it reads the same). */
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

/** What a view is made from: `views.create`'s input without its object. */
export type ViewFromInput = Pick<CreateViewInput, "config" | "name" | "options" | "type">;

/**
 * Inserts a view at the end of the object's list, with everyone's layer: its type resolved
 * (BAD_REQUEST for one no plugin declares), its config's attributes named by id and sanitized, its
 * options resolved and parsed. `views.create` and a sample's views both make theirs here; whether
 * the type's plugin is on is the caller's to check.
 */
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

/** Every object starts with an "All <plural>" table: a view with no layer, all defaults. */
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

/** A view of the workspace, by id; NOT_FOUND otherwise. */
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

/** The view a ref names among `rows`: by id, or by name (case-insensitively) when only one has it. */
const findViewRow = (
  object: Pick<ObjectRow, "labelPlural">,
  rows: readonly ViewRow[],
  ref: string,
) => {
  const byId = rows.find((row) => row.id === ref);
  if (byId) {
    return byId;
  }
  const name = ref.toLowerCase();
  const named = rows.filter((row) => row.name.toLowerCase() === name);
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
    `${object.labelPlural} has no view "${ref}". Its views: ${rows.map((row) => row.name).join(", ")}.`,
  );

/**
 * The view an input names on its object: by id, or by name (case-insensitively) when only one of
 * them has it. NOT_FOUND naming the object's views, or BAD_REQUEST with the ids of the views that
 * share the name.
 */
const resolveViewRow = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, ref.object);
  const rows = await loadViewRows(db, workspace.organizationId, [object.id]);
  const row = findViewRow(object, rows, ref.view);
  if (!row) {
    throw noSuchView(object, rows, ref.view);
  }
  return { object, row };
};

/**
 * Locks the object's list of views inside `tx`, so two changes at once can't take away its last
 * view or interleave an order. Parents only, and first:
 * - The workspace's row, `FOR KEY SHARE`: deleting the workspace waits here, before its cascade
 *   holds a child. Only that delete conflicts: changes to other objects go on meanwhile.
 * - The object's row, as in `deleteObject`, which orders these writers. `FOR NO KEY UPDATE`: what
 *   only references the object (a new view, a record's activity) is still written meanwhile.
 * Returns the object's views as they stand under the lock.
 */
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

/** The view as `toView` takes it, with its type's state here now. */
const toViewOf = async (organizationId: string, row: ViewRow, resolved: ResolvedView) =>
  toView(row, resolved, await viewTypeStates(organizationId)(resolved.type));

/** Logs a view's entry inside `tx` (`logConfigActivity`); its ids. */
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

/**
 * The paths `paths` names (`true`: every path `fields` sets), a `column:` path's attribute
 * named by id, slug or label as stored (by id): BAD_REQUEST for one the object lacks.
 */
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

/**
 * One layer of a view as a write sees it: the view as it resolves once `change` is made to that
 * layer, and as it resolves without the layer (what a path reset there reads).
 */
interface LayerWrite {
  below: ResolvedView;
  resolveWith: (change: LayerChange) => ResolvedView;
}

/** What a write makes of one layer's fields. */
interface ViewLayerChange {
  reset: string[];
  set: LayerValues;
}

const columnsById = (columns: readonly ViewColumn[]) =>
  new Map(columns.map((column) => [column.attributeId, column]));

/** Whether two columns show the same: one absent shows visible, unpinned, at its natural width. */
const sameColumn = (a: ViewColumn | undefined, b: ViewColumn | undefined) =>
  (a?.hidden ?? false) === (b?.hidden ?? false) && a?.pinned === b?.pinned && a?.width === b?.width;

/**
 * The order the grid shows an object's columns in: those listed, then the rest in definition
 * order. Hidden attributes don't show, so their place doesn't count.
 */
const shownOrder = (columns: readonly ViewColumn[], attributes: readonly AttributeRow[]) => {
  const shown = attributes.filter(isVisibleAttribute).map((row) => row.id);
  const isShown = new Set(shown);
  const listed = new Set(
    columns.map((column) => column.attributeId).filter((id) => isShown.has(id)),
  );
  return [...listed, ...shown.filter((id) => !listed.has(id))].join(" ");
};

/**
 * What writing `columns` makes of one layer. Only a column that would show otherwise changes:
 * reset when the layer below shows it as asked, else set; a column left out shows as one not
 * listed (visible, after those listed). The order changes only when it would show otherwise. So
 * a person's width on one column outlasts everyone's later change to another.
 */
const columnsChange = (
  attributes: readonly AttributeRow[],
  write: LayerWrite,
  columns: readonly ViewColumn[],
): ViewLayerChange => {
  const asked = columnsById(columns);
  const current = columnsById(write.resolveWith({}).config.columns);
  const below = columnsById(write.below.config.columns);
  const change: ViewLayerChange = { reset: [], set: {} };
  for (const attributeId of new Set([...asked.keys(), ...current.keys()])) {
    const column = asked.get(attributeId) ?? { attributeId, hidden: false };
    if (sameColumn(column, current.get(attributeId))) {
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

/** What changing a view makes of the layer `write` writes: only the parts named. */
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
  const written = columnsChange(attributes, write, next.columns);
  return { reset: written.reset, set: { ...set, ...written.set } };
};

/** `fields` without the `column:` paths of attributes the object no longer has. */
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

/**
 * BAD_REQUEST when `type` switches the view to a type whose plugin is off: `current` is the type
 * it has now, where the change applies.
 */
const assertSwitchable = async (
  organizationId: string,
  current: string,
  type: string | undefined,
) => {
  if (type !== undefined && type !== current) {
    await assertViewTypeOn(db, organizationId, requireViewType(type));
  }
};

/**
 * BAD_REQUEST, rolling the write back, when it changed everyone's type (`delta`) to one whose
 * plugin is off: a type promoted from someone's own view is checked only once it is promoted.
 */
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

/**
 * Changes a view for the acted-for person only (FORBIDDEN for nobody): `reset` puts parts back to
 * everyone's, then the parts of its shared config the patch names, its type and its type's options
 * (merged) are set over the view as it resolves for them. Options are read again only when given
 * or the type changes, so a board whose field was deleted can still be changed otherwise.
 */
export const updateView = async (workspace: WorkspaceContext, input: UpdateViewInput) => {
  actingPersonId(workspace);
  const { object, row } = await resolveViewRow(workspace, input);
  const attributes = await loadAttributeRows(db, workspace.organizationId, row.objectId);
  const target = viewTarget(row.id);
  const before = resolvedView(await readLayers(db, workspace, target), attributes);
  await assertSwitchable(workspace.organizationId, before.type, input.type);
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

/**
 * Changes a view for everyone: `promote` makes the acted-for person's own parts everyone's (all,
 * or those named), `reset` puts parts of everyone's view back to the defaults, then the config,
 * options and type change everyone's view as `updateView` changes one person's, and `name`
 * renames it, in one transaction, which logs each layer changed and the rename.
 */
export const saveViewForEveryone = async (
  workspace: WorkspaceContext,
  input: SaveViewForEveryoneInput,
) => {
  const { object, row } = await resolveViewRow(workspace, input);
  const attributes = await loadAttributeRows(db, workspace.organizationId, row.objectId);
  const target = viewTarget(row.id);
  const { everyone } = await readLayers(db, workspace, target);
  await assertSwitchable(
    workspace.organizationId,
    everyonesView(everyone, attributes).type,
    input.type,
  );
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

/**
 * Deletes a view for everyone, keeping it and every layer of it (everyone's and each person's) in
 * its `view_deleted` entry, whose undo brings them back.
 */
export const deleteView = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const { object, row } = await resolveViewRow(workspace, ref);
  const activityIds = await db.transaction(async (tx) => {
    const rows = await lockObjectViews(tx, workspace.organizationId, row.objectId);
    const locked = rows.find(({ id }) => id === row.id);
    if (!locked) {
      throw notFound("No such view in this workspace.");
    }
    if (rows.length <= 1) {
      throw badRequest(
        `${object.labelPlural}' last view can't be deleted: an object always has a view.`,
      );
    }
    const layers = await viewLayersOf(tx, workspace.organizationId, row.id);
    await tx.delete(view).where(eq(view.id, row.id));
    return await logViewActivity(tx, workspace, row.objectId, {
      kind: "view_deleted",
      layers,
      view: {
        createdBy: locked.createdBy,
        id: locked.id,
        name: locked.name,
        position: locked.position,
      },
    });
  });
  return { activityIds, deleted: true };
};

/**
 * Sets the order of an object's views: the `i`-th view named gets position `i`. Every one of them
 * must be named, each once; a name twice is BAD_REQUEST (the list's own mistake). A name the
 * object has no view for, or a list missing one (a view was made or deleted since the caller read
 * them), is BAD_REQUEST `listChanged`. Each view that moved is logged with its place before.
 */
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

/** A view's own fields as they stand on its row. */
const viewFieldsOfRow = (row: ViewRow): Required<ViewFields> => ({
  name: row.name,
  position: row.position,
});

/**
 * Undoes a `view_updated` entry inside `tx`: each field it changed (the name, the place) goes back
 * to what it was, unless it changed again since. CONFLICT when every one did, or the view is gone
 * (NOT_FOUND). Logs the undo as an entry reverting `entryId`; its ids.
 */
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

/**
 * Undoes a `view_deleted` entry inside `tx`: the view comes back with its id, name and place, and
 * its layers (those of people still in the workspace). CONFLICT when it is back already; NOT_FOUND
 * once its object is gone. Logs the undo as the view's creation, reverting `entryId`; its ids.
 */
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

/** A view entry to undo (`undoViewChange`): which, of which object, and what it recorded. */
export interface ViewChangeEntry {
  body: Extract<ConfigActivityBody, { kind: "view_deleted" | "view_updated" }>;
  id: string;
  objectId: string;
}

/** Undoes a view's rename, move or delete inside `tx` (see `undoViewUpdate`, `undoViewDelete`). */
export const undoViewChange = (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  { body, id, objectId }: ViewChangeEntry,
) =>
  body.kind === "view_updated"
    ? undoViewUpdate(tx, workspace, id, objectId, body)
    : undoViewDelete(tx, workspace, id, objectId, body);

/**
 * The config of a view a list of `objectId`'s records names (`records.list`), as it resolves for
 * the caller, sanitized; NOT_FOUND for no such view, BAD_REQUEST when it is another object's.
 */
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
