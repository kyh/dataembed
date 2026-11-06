/**
 * Saved views. A view has a type (the table, or a plugin's view type such as `kanban/board`) and a
 * config stored whole as jsonb: the parts every type shares, its attributes by id (an input may
 * name them by id, slug or label), and each type's own options under `options[type]`, so a view
 * switched to another type and back gets its options again. Configs are sanitized against the
 * object's attributes on every read and write (`sanitizeViewConfig`): references to deleted
 * attributes are dropped, filters keep only conditions the attribute's current type takes, sorts
 * keep only column-stored attributes, and a type's options lose what names a field gone or
 * retyped. An update's shared config is a patch merged into the stored one; its options merge into
 * the stored options of its type.
 *
 * A view is shared (everyone in the workspace sees it) or personal (only its owner does): every
 * read is filtered to what the caller sees, so another member's personal view is not found. An
 * object always keeps one shared view.
 *
 * A view's type may be one this build doesn't know, or whose plugin is off: it still reads (with
 * `typeState` saying so, and the app shows it as a table) and can still be renamed, but views of
 * it can't be made or switched to.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { resolveAttributeRefs } from "@repo/contract/crm/attribute-ref";
import type {
  CreateViewInput,
  ReorderViewsInput,
  UpdateViewInput,
  View,
  ViewConfig,
  ViewRefInput,
  ViewSharedConfig,
  ViewTypeState,
} from "@repo/contract/crm/view-schema";
import {
  emptyViewConfig,
  sanitizeViewConfig,
  TABLE_VIEW_TYPE,
  viewConfigSchema,
  viewSharedConfigSchema,
} from "@repo/contract/crm/view-schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, inArray, isNull, max, or, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { view } from "@repo/db/drizzle-schema";

import { enabledPluginIds } from "../plugins/installation-store";
import { getPluginRegistry, registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { mergeConfigPatch } from "./config-patch";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, ObjectRow, ViewRow } from "./dto";
import { toView } from "./dto";
import { badRequest, firstIssueText, notFound, parseOrBadRequest } from "./errors";
import { loadAttributeRows, requireObjectRow, resolveAttribute } from "./metadata";
import type { RegisteredViewType } from "./view-types";

/** Who a read is for: views are filtered to the shared ones and the caller's own. */
type Viewer = Pick<WorkspaceContext, "organizationId" | "userId">;

/** The views `viewer` sees: shared ones, and their own personal ones. */
const visibleTo = ({ organizationId, userId }: Viewer) =>
  and(
    eq(view.organizationId, organizationId),
    userId === null
      ? isNull(view.ownerUserId)
      : or(isNull(view.ownerUserId), eq(view.ownerUserId, userId)),
  );

/** The config as the object's attributes and the registered view types now stand. */
const sanitized = (config: ViewConfig, attributes: readonly AttributeRow[]) =>
  sanitizeViewConfig(config, attributes, {
    filterVariantOf: (row) => registeredFieldType(row.type)?.filterVariant,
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

/** A stored config, parsed (an unreadable one falls back to the empty view) and sanitized. */
const readViewConfig = (row: ViewRow, attributes: readonly AttributeRow[]) => {
  const parsed = viewConfigSchema.safeParse(row.config);
  return sanitized(parsed.success ? parsed.data : emptyViewConfig(), attributes);
};

/**
 * How each view type can show in the workspace now (O34): `unknown` when no bundled plugin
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

/** View rows as clients see them, each config sanitized with its object's attributes. */
const toViewsOf = (
  organizationId: string,
  rows: readonly ViewRow[],
  attributesOf: (row: ViewRow) => readonly AttributeRow[],
): Promise<View[]> => {
  const stateOf = viewTypeStates(organizationId);
  return Promise.all(
    rows.map(async (row) =>
      toView(row, readViewConfig(row, attributesOf(row)), await stateOf(row.type)),
    ),
  );
};

/** The view rows `viewer` sees of these objects, each object's in order (position, then age). */
export const loadViewRows = (executor: DbExecutor, viewer: Viewer, objectIds: readonly string[]) =>
  executor
    .select()
    .from(view)
    .where(and(visibleTo(viewer), inArray(view.objectId, objectIds)))
    .orderBy(asc(view.position), asc(view.createdAt));

/**
 * Objects' views `viewer` sees, each object's in order, as clients see them, by object id (every
 * object of `attributesByObject`, whose attributes sanitize its views' configs, has an entry).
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
  const rows = await loadViewRows(executor, viewer, [...byObject.keys()]);
  const views = await toViewsOf(
    viewer.organizationId,
    rows,
    (row) => attributesByObject.get(row.objectId) ?? [],
  );
  for (const listed of views) {
    byObject.get(listed.objectId)?.push(listed);
  }
  return byObject;
};

/** One object's view rows as clients see them, each config sanitized with its `attributes`. */
export const toViews = (
  organizationId: string,
  rows: readonly ViewRow[],
  attributes: readonly AttributeRow[],
) => toViewsOf(organizationId, rows, () => attributes);

/** An object's views `viewer` sees, in order, as clients see them. */
export const listViews = async (
  executor: DbExecutor,
  viewer: Viewer,
  objectId: string,
  attributes: readonly AttributeRow[],
) => toViews(viewer.organizationId, await loadViewRows(executor, viewer, [objectId]), attributes);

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
const assertViewTypeOn = async (organizationId: string, viewType: RegisteredViewType) => {
  if (viewType.tier === "core") {
    return;
  }
  const enabled = await enabledPluginIds(organizationId);
  if (!enabled.has(viewType.pluginId)) {
    const kind = viewType.declaration.title.toLowerCase();
    throw badRequest(
      `Turn on the ${viewType.pluginName} plugin (Settings → Plugins) to make ${kind}s.`,
    );
  }
};

/** The label of a field type a reference takes ("Select"), as people read it. */
const typeLabel = (type: string) => registeredFieldType(type)?.label ?? type;

/** "a Select field", "a Select or Multi-select field", "a field". */
const fieldKind = (types: readonly string[]) =>
  types.length === 0 ? "a field" : `a ${types.map(typeLabel).join(" or ")} field`;

const slugsOf = (attributes: readonly AttributeRow[]) =>
  attributes.length === 0 ? "none" : attributes.map((row) => row.slug).join(", ");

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
    const kind = fieldKind(field?.types ?? []);
    if (resolved.eligible.length === 0) {
      throw badRequest(
        `${object.labelPlural} has no ${kind.slice(2)} for ${resolved.key}: add one first.`,
      );
    }
    throw badRequest(
      resolved.found
        ? `${resolved.key}: ${resolved.found.label} is a ${typeLabel(resolved.found.type)} field; it takes ${kind}: ${slugsOf(resolved.eligible)}.`
        : `${resolved.key}: ${object.labelPlural} has no field "${resolved.name}"; it takes ${kind}: ${slugsOf(resolved.eligible)}.`,
    );
  }
  for (const [key, field] of viewType.attributeRefs) {
    const required = !declaration.options.shape[key]?.safeParse().success;
    if (required && resolved.options[key] === undefined) {
      const eligible = attributes.filter(
        (row) => field.types.length === 0 || field.types.includes(row.type),
      );
      throw badRequest(
        eligible.length === 0
          ? `${object.labelPlural} has no ${fieldKind(field.types).slice(2)} for ${key}: add one first.`
          : `A ${declaration.title} needs ${key}: one of ${object.labelPlural}' ${fieldKind(field.types).slice(2)}s (${slugsOf(eligible)}).`,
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

/**
 * Who sees a view: only the caller when `personal` (BAD_REQUEST for plugin and system work,
 * which acts for nobody), else everyone (null).
 */
const ownerFor = (workspace: WorkspaceContext, personal: boolean) => {
  if (!personal) {
    return null;
  }
  if (workspace.userId === null) {
    throw badRequest("Only a person, or an agent acting for one, can have a personal view.");
  }
  return workspace.userId;
};

interface InsertViewOptions {
  attributes: readonly AttributeRow[];
  createdBy: string | null;
  object: Pick<ObjectRow, "id" | "labelPlural">;
  organizationId: string;
  /** Who alone sees it; null: everyone. */
  ownerUserId: string | null;
}

/** What a view is made from: `views.create`'s input without its object and audience. */
export type ViewFromInput = Pick<CreateViewInput, "config" | "name" | "options" | "type">;

/**
 * Inserts a view at the end of the object's list: its type resolved (BAD_REQUEST for one no
 * plugin declares), its config's attributes named by id and sanitized, its options resolved and
 * parsed. `views.create` and a template's views both make theirs here; whether the type's plugin
 * is on is the caller's to check.
 */
export const insertViewFromInput = async (
  executor: DbExecutor,
  options: InsertViewOptions,
  input: ViewFromInput,
) => {
  const { attributes, object } = options;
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
      config,
      createdBy: options.createdBy,
      name: input.name,
      objectId: object.id,
      organizationId: options.organizationId,
      ownerUserId: options.ownerUserId,
      position: await nextPosition(executor, options.organizationId, object.id),
      type: viewType.id,
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the view returned no row.");
  }
  return { config, row };
};

/** Every object starts with an "All <plural>" table everyone sees. */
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
      config: emptyViewConfig(),
      createdBy: options.createdBy,
      name: `All ${options.labelPlural.toLowerCase()}`,
      objectId: options.objectId,
      organizationId: options.organizationId,
      ownerUserId: null,
      position: await nextPosition(executor, options.organizationId, options.objectId),
      type: TABLE_VIEW_TYPE,
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the view returned no row.");
  }
  return row;
};

/** A view of the workspace `viewer` sees, by id; NOT_FOUND otherwise. */
export const requireViewRow = async (viewer: Viewer, id: string) => {
  const [row] = await db
    .select()
    .from(view)
    .where(and(visibleTo(viewer), eq(view.id, id)));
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
 * The view an input names on its object, among those the caller sees: by id, or by name
 * (case-insensitively) when only one of them has it. NOT_FOUND naming the object's views, or
 * BAD_REQUEST with the ids of the views that share the name.
 */
const resolveViewRow = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, ref.object);
  const rows = await loadViewRows(db, workspace, [object.id]);
  const row = findViewRow(object, rows, ref.view);
  if (!row) {
    throw noSuchView(object, rows, ref.view);
  }
  return { object, row };
};

/**
 * Inside `tx`, BAD_REQUEST unless the object keeps a shared view other than `viewId`: its shared
 * views are locked, so two changes at once can't take away its last one.
 */
const assertAnotherSharedView = async (
  tx: DbExecutor,
  organizationId: string,
  objectId: string,
  viewId: string,
  message: string,
) => {
  const shared = await tx
    .select({ id: view.id })
    .from(view)
    .where(
      and(
        eq(view.organizationId, organizationId),
        eq(view.objectId, objectId),
        isNull(view.ownerUserId),
      ),
    )
    .for("update");
  if (!shared.some((row) => row.id !== viewId)) {
    throw badRequest(message);
  }
};

export const createView = async (workspace: WorkspaceContext, input: CreateViewInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  await assertViewTypeOn(workspace.organizationId, requireViewType(input.type));
  const attributes = await loadAttributeRows(db, workspace.organizationId, object.id);
  const { config, row } = await insertViewFromInput(
    db,
    {
      attributes,
      createdBy: workspace.userId,
      object,
      organizationId: workspace.organizationId,
      ownerUserId: ownerFor(workspace, input.personal),
    },
    input,
  );
  return { view: toView(row, config, "available") };
};

/**
 * Renames a view, changes the parts of its shared config the patch names (see
 * `mergeConfigPatch`), switches its type, merges options into its type's, or makes it personal
 * or shared. Options are read again only when they are given or the type changes, so a board
 * whose field was deleted can still be renamed.
 */
export const updateView = async (workspace: WorkspaceContext, input: UpdateViewInput) => {
  const { object, row: existing } = await resolveViewRow(workspace, input);
  const attributes = await loadAttributeRows(db, workspace.organizationId, existing.objectId);
  const stored = readViewConfig(existing, attributes);
  const nextType = input.type ?? existing.type;
  const switching = nextType !== existing.type;
  let { options } = stored;
  if (switching || input.options !== undefined) {
    const viewType = requireViewType(nextType);
    if (switching) {
      await assertViewTypeOn(workspace.organizationId, viewType);
    }
    const merged = jsonObjectSchema.parse(
      mergeConfigPatch(stored.options[nextType] ?? {}, input.options ?? {}),
    );
    options = withTypeOptions(
      options,
      nextType,
      resolveViewOptions(object, attributes, viewType, merged),
    );
  }
  const shared = withAttributeIds(
    object,
    attributes,
    parseOrBadRequest(
      viewSharedConfigSchema,
      mergeConfigPatch(sharedOf(stored), input.config),
      "view config",
    ),
  );
  const config = sanitized({ ...shared, options }, attributes);
  const ownerUserId =
    input.personal === undefined ? existing.ownerUserId : ownerFor(workspace, input.personal);
  const row = await db.transaction(async (tx) => {
    if (existing.ownerUserId === null && ownerUserId !== null) {
      await assertAnotherSharedView(
        tx,
        workspace.organizationId,
        existing.objectId,
        existing.id,
        `${object.labelPlural} needs a view everyone sees: share another one before making this one yours.`,
      );
    }
    const [updated] = await tx
      .update(view)
      .set({ config, name: input.name ?? existing.name, ownerUserId, type: nextType })
      .where(and(visibleTo(workspace), eq(view.id, existing.id)))
      .returning();
    return updated;
  });
  if (!row) {
    throw notFound("No such view in this workspace.");
  }
  const state = await viewTypeStates(workspace.organizationId)(row.type);
  return { view: toView(row, config, state) };
};

export const deleteView = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const { object, row: existing } = await resolveViewRow(workspace, ref);
  await db.transaction(async (tx) => {
    if (existing.ownerUserId === null) {
      await assertAnotherSharedView(
        tx,
        workspace.organizationId,
        existing.objectId,
        existing.id,
        `${object.labelPlural}' last shared view can't be deleted: an object always has a view everyone sees.`,
      );
    }
    await tx.delete(view).where(and(visibleTo(workspace), eq(view.id, existing.id)));
  });
  return { deleted: true };
};

/**
 * The BAD_REQUEST of a view order that isn't the views the caller sees as they are now: one was
 * added or deleted since the caller read them.
 */
const viewsChanged = (message: string) =>
  new ORPCError("BAD_REQUEST", { data: { reason: "list-changed" }, message });

/**
 * Sets the order of an object's views the caller sees: the `i`-th view named gets position `i`.
 * Every one of them must be named, each once; a name twice is BAD_REQUEST (the list's own
 * mistake). A name the object has no view for, or a list missing one (a view was made or deleted
 * since the caller read them), is BAD_REQUEST `list-changed`. Other members' personal views keep
 * their positions: reads order by position and then age, so they never displace a shared view
 * for anyone else.
 */
export const reorderViews = async (workspace: WorkspaceContext, input: ReorderViewsInput) => {
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  const rows = await loadViewRows(db, workspace, [object.id]);
  const ordered = input.views.map((ref) => {
    const row = findViewRow(object, rows, ref);
    if (!row) {
      throw viewsChanged(noSuchView(object, rows, ref).message);
    }
    return row;
  });
  const ids = new Set(ordered.map((row) => row.id));
  if (ids.size !== ordered.length) {
    throw badRequest("Name each view once.");
  }
  if (ids.size !== rows.length) {
    throw viewsChanged(
      `Name every view of ${object.labelPlural} you see in its new order: ${rows.length} of them, not ${ids.size}.`,
    );
  }
  const positions = ordered.map((row, position) => sql`WHEN ${row.id}::uuid THEN ${position}`);
  await db
    .update(view)
    .set({ position: sql`(CASE ${view.id} ${sql.join(positions, sql` `)} END)::integer` })
    .where(and(visibleTo(workspace), inArray(view.id, [...ids])));
  return { ok: true };
};

/**
 * The sanitized config of a view (`requireViewRow`) a list of `objectId`'s records names
 * (`records.list`); BAD_REQUEST when it is another object's.
 */
export const objectViewConfig = (
  row: ViewRow,
  objectId: string,
  attributes: readonly AttributeRow[],
) => {
  if (row.objectId !== objectId) {
    throw badRequest("That view belongs to another object.");
  }
  return readViewConfig(row, attributes);
};
