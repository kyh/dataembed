import type { ConfigActivityBody, ViewSnapshot } from "@repo/contract/activity/activity-schema";
import { eligibleFields, resolveFieldRefs } from "@repo/contract/field/field-ref";
import { isVisibleField } from "@repo/contract/field/field-schema";
import type { FilterEntry } from "@repo/contract/filter/filter-schema";
import { activeFilterGroup } from "@repo/contract/filter/filter-schema";
import { isSqlCondition } from "@repo/contract/filter/sql-condition";
import type {
  LayerChange,
  LayerDelta,
  LayerEntries,
  Layers,
  LayerTarget,
  LayerValues,
} from "@repo/contract/layer/layer-schema";
import {
  keyOf,
  liveMine,
  resolveEntries,
  withEveryone,
  withMine,
} from "@repo/contract/layer/layers";
import { listSome, pluralize } from "@repo/contract/text";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import {
  columnPath,
  columnValueOf,
  optionsPath,
  viewOf,
  viewValuesOf,
} from "@repo/contract/view/view-layer";
import type {
  CreateViewInput,
  ReorderViewsInput,
  SaveViewForEveryoneInput,
  UpdateViewInput,
  View,
  ViewColumn,
  ViewCommonConfig,
  ViewConfig,
  ViewRefInput,
  ViewTypeState,
} from "@repo/contract/view/view-schema";
import {
  commonConfigOf,
  emptyViewConfig,
  sanitizeViewConfig,
  viewCommonConfigSchema,
} from "@repo/contract/view/view-schema";
import { and, asc, eq, inArray, max } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { objects, views } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import type { NewActivity } from "../activity/activity-log.ts";
import { insertActivity } from "../activity/activity-log.ts";
import {
  badRequest,
  conflict,
  firstIssueText,
  notFound,
  parseOrBadRequest,
  preconditionFailed,
} from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { fieldKind, fieldRefRefusal } from "../field/field-refs.ts";
import { registeredFieldType } from "../field/field-types.ts";
import { undoneKeys } from "../layer/config-changes.ts";
import { mergeConfigPatch } from "../layer/config-patch.ts";
import {
  insertEveryoneLayer,
  lockWorkspaceRow,
  readLayers,
  readViewLayers,
  restoreViewLayers,
  saveForEveryoneIn,
  viewLayersOf,
  writeLayers,
} from "../layer/layers.ts";
import { pickByIdOrName } from "../names.ts";
import { isSortable } from "../object/capabilities.ts";
import {
  loadFieldRowsByObject,
  loadObjectSchema,
  nameList,
  requireObjectRow,
  resolveField,
  slugList,
} from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import type { PluginAvailability } from "../plugin/availability.ts";
import { loadPluginAvailability } from "../plugin/availability.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import type { Move } from "../reorder.ts";
import { planReorder, undoOrder, writeOrder } from "../reorder.ts";
import { openViewLinkNamesOf } from "../view-link/open-view-links.ts";
import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context.ts";
import type { ViewRow } from "./view-dto.ts";
import { toView } from "./view-dto.ts";
import type { RegisteredViewType } from "./view-types.ts";

type Viewer = Pick<ActingContext, "workspaceId" | "userId">;

const viewTarget = (viewId: string) => ({ kind: "view", viewId }) satisfies LayerTarget;

const sanitized = (config: ViewConfig, fields: readonly FieldRow[]) => {
  const kept = sanitizeViewConfig(config, fields, {
    filterVariantOf: (row) => registeredFieldType(row.type)?.filterVariant,
    isSortable,
    viewTypeOf: (type) => getPluginRegistry().viewTypes.get(type),
  });

  return { ...kept, filter: activeFilterGroup(kept.filter) };
};

const withFieldIds = (
  object: Pick<ObjectRow, "labelPlural">,
  fields: readonly FieldRow[],
  config: ViewCommonConfig,
) => {
  const idOf = (ref: string) => resolveField(object.labelPlural, fields, ref).id;
  const columnIds = new Set<string>();

  return {
    ...config,
    columns: config.columns.map((column) => {
      const fieldId = idOf(column.field);

      if (columnIds.has(fieldId)) {
        throw badRequest("Each field can appear in a view once.");
      }

      columnIds.add(fieldId);

      return { ...column, field: fieldId };
    }),
    filter: {
      conditions: config.filter.conditions.map((condition) =>
        isSqlCondition(condition) ? condition : { ...condition, field: idOf(condition.field) },
      ),
      join: config.filter.join,
    },
    sorts: config.sorts.map((sort) => ({ ...sort, field: idOf(sort.field) })),
  };
};

/** `config` with each field a condition reaches through a reference by its id. */
const relatedIdsIn = async <TConfig extends { filter?: { conditions?: FilterEntry[] } }>(
  executor: DbExecutor,
  object: Pick<ObjectRow, "labelPlural" | "workspaceId">,
  fields: readonly FieldRow[],
  config: TConfig | undefined,
) => {
  const conditions = config?.filter?.conditions ?? [];

  const references = conditions.flatMap((condition) => {
    if (isSqlCondition(condition) || condition.related === undefined) {
      return [];
    }

    const reference = resolveField(object.labelPlural, fields, condition.field);
    const link = reference.type === "record_reference" ? reference.config.reference : undefined;

    if (!link) {
      throw badRequest(`${reference.label} isn't a reference, so it has no related fields.`);
    }

    return [
      {
        condition,
        reference,
        related: condition.related,
        targetObjectId: link.targetObjectId,
      },
    ];
  });

  if (config === undefined || references.length === 0) {
    return config;
  }

  const targets = await loadFieldRowsByObject(
    executor,
    object.workspaceId,
    references.map(({ targetObjectId }) => targetObjectId),
  );

  const resolved = new Map(
    references.map(({ condition, reference, related, targetObjectId }) => [
      condition,
      resolveField(reference.label, targets.get(targetObjectId) ?? [], related).id,
    ]),
  );

  return {
    ...config,
    filter: {
      ...config.filter,
      conditions: conditions.map((condition) => {
        const related = isSqlCondition(condition) ? undefined : resolved.get(condition);

        return related === undefined ? condition : { ...condition, related };
      }),
    },
  };
};

const resolvedView = (layers: Layers, fields: readonly FieldRow[]) => {
  const { mine, values } = resolveEntries(layers);
  const { config, type } = viewOf(values);

  return { config: sanitized(config, fields), mine, type };
};

type ResolvedView = ReturnType<typeof resolvedView>;

const everyonesView = (everyone: LayerEntries, fields: readonly FieldRow[]) =>
  resolvedView({ everyone, me: {} }, fields);

const viewTypeStateOf = (availability: PluginAvailability, type: string) => {
  const viewType = getPluginRegistry().viewTypes.get(type);

  if (!viewType) {
    return "unknown" satisfies ViewTypeState;
  }

  return (
    availability.isOn(viewType.pluginId) ? "available" : "plugin_off"
  ) satisfies ViewTypeState;
};

const loadViewRows = (executor: DbExecutor, workspaceId: string, objectIds: readonly string[]) =>
  executor
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, workspaceId), inArray(views.objectId, objectIds)))
    .orderBy(asc(views.position), asc(views.createdAt));

export const listViewsByObject = async (
  executor: DbExecutor,
  viewer: Viewer,
  fieldsByObject: ReadonlyMap<string, readonly FieldRow[]>,
) => {
  const byObject = new Map<string, View[]>([...fieldsByObject.keys()].map((id) => [id, []]));

  if (byObject.size === 0) {
    return byObject;
  }

  const rows = await loadViewRows(executor, viewer.workspaceId, [...byObject.keys()]);

  const [layers, availability] = await Promise.all([
    readViewLayers(
      executor,
      viewer,
      rows.map((row) => row.id),
    ),
    loadPluginAvailability(viewer.workspaceId),
  ]);

  for (const row of rows) {
    const resolved = resolvedView(
      layers.get(row.id) ?? { everyone: {}, me: {} },
      fieldsByObject.get(row.objectId) ?? [],
    );

    byObject
      .get(row.objectId)
      ?.push(toView(row, resolved, viewTypeStateOf(availability, resolved.type)));
  }

  return byObject;
};

const nextPosition = async (executor: DbExecutor, workspaceId: string, objectId: string) => {
  const [row] = await executor
    .select({ position: max(views.position) })
    .from(views)
    .where(and(eq(views.workspaceId, workspaceId), eq(views.objectId, objectId)));

  return (row?.position ?? -1) + 1;
};

const requireViewType = (type: string) => {
  const registry = getPluginRegistry();
  const viewType = registry.viewTypes.get(type);

  if (!viewType) {
    throw badRequest(
      `There is no view type "${type}". The view types: ${[...registry.viewTypes.keys()].join(", ")}.`,
    );
  }

  return viewType;
};

const requireViewTypeOn = (availability: PluginAvailability, type: string) => {
  const viewType = requireViewType(type);
  const refusal = availability.refusal(viewType.pluginId);

  if (refusal !== null) {
    throw preconditionFailed(refusal);
  }

  return viewType;
};

const resolveViewOptions = (
  object: Pick<ObjectRow, "labelPlural">,
  fields: readonly FieldRow[],
  viewType: RegisteredViewType,
  options: JsonObject,
) => {
  const { declaration } = viewType;
  const resolved = resolveFieldRefs(options, viewType.fieldRefs, fields);

  if (!resolved.ok) {
    const ref = viewType.fieldRefs.get(resolved.key);
    throw badRequest(fieldRefRefusal(resolved, ref, object.labelPlural));
  }

  for (const [key, ref] of viewType.fieldRefs) {
    const required = declaration.options.shape[key]?.safeParse(undefined).success !== true;

    if (required && resolved.options[key] === undefined) {
      const eligible = eligibleFields(ref.types, fields);
      throw badRequest(
        eligible.length === 0
          ? `${object.labelPlural} has no ${fieldKind(ref.types)} for ${key}: add one first.`
          : `A ${declaration.title} needs ${key}: one of ${object.labelPlural}' ${fieldKind(ref.types)}s (${slugList(eligible)}).`,
      );
    }
  }

  const parsed = declaration.options.safeParse(resolved.options);

  if (!parsed.success) {
    throw badRequest(`${declaration.title} options: ${firstIssueText(parsed.error)}`);
  }

  return jsonObjectSchema.parse(parsed.data);
};

const withTypeOptions = (options: ViewConfig["options"], type: string, typeOptions: JsonObject) => {
  const { [type]: _replaced, ...others } = options;

  return Object.keys(typeOptions).length === 0 ? others : { ...others, [type]: typeOptions };
};

interface InsertViewOptions {
  createdByUserId: string | null;
  fields: readonly FieldRow[];
  object: Pick<ObjectRow, "id" | "labelPlural" | "workspaceId">;
}

type ViewFromInput = Pick<CreateViewInput, "config" | "name" | "options" | "type">;

/** A view's stored config and type from what a person or agent writes: fields by slug or id. */
const viewFromInput = async (
  executor: DbExecutor,
  { fields, object }: InsertViewOptions,
  input: ViewFromInput,
) => {
  const viewType = requireViewType(input.type);
  const written = await relatedIdsIn(executor, object, fields, input.config);
  const common = withFieldIds(object, fields, written ?? commonConfigOf(emptyViewConfig()));
  const typeOptions = resolveViewOptions(object, fields, viewType, input.options ?? {});

  return {
    config: sanitized(
      { ...common, options: withTypeOptions({}, viewType.id, typeOptions) },
      fields,
    ),
    type: viewType.id,
  };
};

/** Whether the type's plugin is on is the caller's to check. */
export const insertViewFromInput = async (
  executor: DbExecutor,
  options: InsertViewOptions,
  input: ViewFromInput,
) => {
  const { createdByUserId, object } = options;
  const { workspaceId } = object;
  const { config, type } = await viewFromInput(executor, options, input);

  const [row] = await executor
    .insert(views)
    .values({
      createdByUserId,
      name: input.name,
      objectId: object.id,
      position: await nextPosition(executor, workspaceId, object.id),
      workspaceId,
    })
    .returning();

  if (!row) {
    throw new Error("Inserting the view returned no row.");
  }

  await insertEveryoneLayer(
    executor,
    workspaceId,
    viewTarget(row.id),
    viewValuesOf({ config, type }),
  );

  return { config, row, type };
};

const requireViewRow = async (workspaceId: string, id: string) => {
  const [row] = await db
    .select()
    .from(views)
    .where(and(eq(views.workspaceId, workspaceId), eq(views.id, id)));

  if (!row) {
    throw notFound("No such view in this workspace.");
  }

  return row;
};

const findViewRow = (
  object: Pick<ObjectRow, "labelPlural">,
  rows: readonly ViewRow[],
  ref: string,
) =>
  pickByIdOrName(rows, ref, {
    name: (row) => row.name,
    noun: `views of ${object.labelPlural}`,
  });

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

export const resolveViewRow = async (
  workspace: WorkspaceContext,
  ref: ViewRefInput,
  executor: DbExecutor = db,
) => {
  const { fields, object } = await loadObjectSchema(executor, workspace.workspaceId, ref.object);
  const rows = await loadViewRows(executor, workspace.workspaceId, [object.id]);

  return { fields, object, row: requireViewIn(object, rows, ref.view) };
};

const lockObjectViews = async (tx: DbExecutor, workspaceId: string, objectId: string) => {
  await lockWorkspaceRow(tx, workspaceId);
  await tx
    .select({ id: objects.id })
    .from(objects)
    .where(and(eq(objects.workspaceId, workspaceId), eq(objects.id, objectId)))
    .for("no key update");

  return await loadViewRows(tx, workspaceId, [objectId]);
};

const toViewOf = async (
  executor: DbExecutor,
  workspaceId: string,
  row: ViewRow,
  resolved: ResolvedView,
) =>
  toView(
    row,
    resolved,
    viewTypeStateOf(await loadPluginAvailability(workspaceId, { executor }), resolved.type),
  );

const logViewActivity = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  objectId: string,
  body: NewActivity<ConfigActivityBody>["body"],
  revertsActivityId?: string,
) => await insertActivity(tx, workspace, [{ body, objectId, recordId: null, revertsActivityId }]);

export const createView = async (
  workspace: WorkspaceContext,
  input: CreateViewInput,
  executor: DbExecutor = db,
) => {
  const { fields, object } = await loadObjectSchema(executor, workspace.workspaceId, input.object);
  requireViewTypeOn(await loadPluginAvailability(workspace.workspaceId, { executor }), input.type);

  const { activityIds, config, row, type } = await executor.transaction(async (tx) => {
    const inserted = await insertViewFromInput(
      tx,
      { createdByUserId: workspace.userId, fields, object },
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
  entries: LayerEntries,
  object: Pick<ObjectRow, "labelPlural">,
  fields: readonly FieldRow[],
) =>
  paths === true
    ? Object.keys(entries)
    : paths.map((path) => {
        const column = keyOf(path, "column");

        return column === null
          ? path
          : columnPath(resolveField(object.labelPlural, fields, column).id);
      });

interface LayerWrite {
  below: ResolvedView;
  resolveWith: (change: LayerChange) => ResolvedView;
}

interface ViewLayerChange {
  reset: string[];
  set: LayerValues;
}

const columnsById = (columns: readonly ViewColumn[]) =>
  new Map(columns.map((column) => [column.field, column]));

const sameColumn = (a: ViewColumn | undefined, b: ViewColumn | undefined) =>
  (a?.hidden ?? false) === (b?.hidden ?? false) && a?.pinned === b?.pinned && a?.width === b?.width;

const shownOrder = (columns: readonly ViewColumn[], fields: readonly FieldRow[]) => {
  const shown = fields.flatMap((row) => (isVisibleField(row) ? [row.id] : []));
  const isShown = new Set(shown);

  const listed = new Set(
    columns.flatMap((column) => (isShown.has(column.field) ? [column.field] : [])),
  );

  return [...listed, ...shown.filter((id) => !listed.has(id))].join(" ");
};

const columnsChange = (
  fields: readonly FieldRow[],
  write: LayerWrite,
  current: ResolvedView,
  columns: readonly ViewColumn[],
) => {
  const asked = columnsById(columns);
  const shown = columnsById(current.config.columns);
  const below = columnsById(write.below.config.columns);
  const change: ViewLayerChange = { reset: [], set: {} };

  for (const fieldId of new Set([...asked.keys(), ...shown.keys()])) {
    const column = asked.get(fieldId) ?? { field: fieldId, hidden: false };

    if (sameColumn(column, shown.get(fieldId))) {
      continue;
    }

    if (sameColumn(column, below.get(fieldId))) {
      change.reset.push(columnPath(fieldId));
    } else {
      change.set[columnPath(fieldId)] = columnValueOf(column);
    }
  }

  const order = shownOrder(columns, fields);

  const showsInOrder = (candidate: LayerChange) =>
    shownOrder(write.resolveWith(candidate).config.columns, fields) === order;

  if (showsInOrder(change)) {
    return change;
  }

  const inherited = { ...change, reset: [...change.reset, "columnOrder"] };

  if (showsInOrder(inherited)) {
    return inherited;
  }

  return {
    ...change,
    set: { ...change.set, columnOrder: columns.map((column) => column.field) },
  };
};

const viewChange = (
  object: Pick<ObjectRow, "labelPlural">,
  fields: readonly FieldRow[],
  write: LayerWrite,
  change: Pick<UpdateViewInput, "config" | "options" | "type">,
) => {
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
      fields,
      requireViewType(nextType),
      merged,
    );
  }

  if (change.config === undefined) {
    return { reset: [], set };
  }

  const common = withFieldIds(
    object,
    fields,
    parseOrBadRequest(
      viewCommonConfigSchema,
      mergeConfigPatch(commonConfigOf(current.config), change.config),
      "view config",
    ),
  );

  const next = sanitized({ ...common, options: current.config.options }, fields);
  const { columns, filter, rowHeight, sorts } = change.config;
  Object.assign(
    set,
    viewValuesOf({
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

  const written = columnsChange(fields, write, current, next.columns);

  return { reset: written.reset, set: { ...set, ...written.set } };
};

const withoutGoneColumns = (entries: LayerEntries, fields: readonly FieldRow[]) => {
  const ids = new Set(fields.map((row) => row.id));

  return Object.fromEntries(
    Object.entries(entries).filter(([path]) => {
      const fieldId = keyOf(path, "column");

      return fieldId === null || ids.has(fieldId);
    }),
  );
};

const assertSwitchable = async (
  executor: DbExecutor,
  workspaceId: string,
  type: string | undefined,
  currentType: () => Promise<string>,
) => {
  if (type !== undefined && type !== (await currentType())) {
    requireViewTypeOn(await loadPluginAvailability(workspaceId, { executor }), type);
  }
};

const assertTypeWritten = async (
  tx: DbExecutor,
  workspaceId: string,
  delta: LayerDelta | undefined,
  type: string,
) => {
  if (
    delta !== undefined &&
    (Object.hasOwn(delta.after, "type") || Object.hasOwn(delta.before, "type"))
  ) {
    requireViewTypeOn(await loadPluginAvailability(workspaceId, { executor: tx }), type);
  }
};

export const updateView = async (workspace: WorkspaceContext, input: UpdateViewInput) => {
  const { fields, object, row } = await resolveViewRow(workspace, input);
  const linked = { ...input, config: await relatedIdsIn(db, object, fields, input.config) };
  const target = viewTarget(row.id);
  await assertSwitchable(
    db,
    workspace.workspaceId,
    input.type,
    async () => resolvedView(await readLayers(db, workspace, target), fields).type,
  );

  const { activityIds, after } = await writeLayers(workspace, target, ["me"], (layers) => {
    const reset =
      input.reset === undefined ? [] : pathsOf(input.reset, liveMine(layers), object, fields);

    const cleared = { ...layers, me: withMine(layers, { reset }) };

    const write: LayerWrite = {
      below: everyonesView(layers.everyone, fields),
      resolveWith: (change) => resolvedView({ ...cleared, me: withMine(cleared, change) }, fields),
    };

    const change = viewChange(object, fields, write, linked);

    return { ...cleared, me: withoutGoneColumns(withMine(cleared, change), fields) };
  });

  return {
    activityIds,
    view: await toViewOf(db, workspace.workspaceId, row, resolvedView(after, fields)),
  };
};

export const saveViewForEveryone = async (
  workspace: WorkspaceContext,
  input: SaveViewForEveryoneInput,
  executor: DbExecutor = db,
) => {
  const { fields, object, row } = await resolveViewRow(workspace, input, executor);
  const linked = { ...input, config: await relatedIdsIn(executor, object, fields, input.config) };
  const target = viewTarget(row.id);
  await assertSwitchable(executor, workspace.workspaceId, input.type, async () => {
    const { everyone } = await readLayers(executor, workspace, target);

    return everyonesView(everyone, fields).type;
  });

  const { activityIds, after, renamed } = await executor.transaction(async (tx) => {
    const written = await saveForEveryoneIn(tx, workspace, target, {
      promote: input.promote,
      paths: (layers, selected) => pathsOf(selected, liveMine(layers), object, fields),
      edit: (promoted) => {
        const reset =
          input.reset === undefined ? [] : pathsOf(input.reset, promoted.everyone, object, fields);

        const cleared = withEveryone(promoted.everyone, { reset });

        const write: LayerWrite = {
          below: everyonesView({}, fields),
          resolveWith: (change) => everyonesView(withEveryone(cleared, change), fields),
        };

        const change = viewChange(object, fields, write, linked);

        return {
          everyone: withoutGoneColumns(withEveryone(cleared, change), fields),
          me: withoutGoneColumns(promoted.me, fields),
        };
      },
    });

    await assertTypeWritten(
      tx,
      workspace.workspaceId,
      written.deltas.everyone,
      everyonesView(written.after.everyone, fields).type,
    );

    if (input.name === undefined || input.name === row.name) {
      return { activityIds: written.activityIds, after: written.after, renamed: row };
    }

    const [updated] = await tx
      .update(views)
      .set({ name: input.name })
      .where(and(eq(views.workspaceId, workspace.workspaceId), eq(views.id, row.id)))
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
    view: await toViewOf(executor, workspace.workspaceId, renamed, resolvedView(after, fields)),
  };
};

export const deleteView = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  const object = await requireObjectRow(db, workspace.workspaceId, ref.object);

  const activityIds = await db.transaction(async (tx) => {
    const rows = await lockObjectViews(tx, workspace.workspaceId, object.id);
    const row = requireViewIn(object, rows, ref.view);

    if (rows.length <= 1) {
      throw badRequest(
        `${object.labelPlural}' last view can't be deleted: an object always has a view.`,
      );
    }

    await tx.select({ id: views.id }).from(views).where(eq(views.id, row.id)).for("update");
    const openLinks = await openViewLinkNamesOf(tx, workspace.workspaceId, row.id);

    if (openLinks.length > 0) {
      throw preconditionFailed(
        `“${row.name}” has ${pluralize(openLinks.length, "open public link")} (${listSome(
          openLinks.map((name) => `“${name}”`),
          3,
        )}): revoke ${openLinks.length === 1 ? "it" : "them"} first.`,
      );
    }

    const layers = await viewLayersOf(tx, workspace.workspaceId, row.id);
    await tx.delete(views).where(eq(views.id, row.id));

    return await logViewActivity(tx, workspace, object.id, {
      kind: "view_deleted",
      layers,
      view: {
        createdByUserId: row.createdByUserId,
        id: row.id,
        name: row.name,
        position: row.position,
      },
    });
  });

  return { activityIds, deleted: true };
};

export const reorderViews = async (workspace: WorkspaceContext, input: ReorderViewsInput) => {
  const object = await requireObjectRow(db, workspace.workspaceId, input.object);

  const activityIds = await db.transaction(async (tx) => {
    const rows = await lockObjectViews(tx, workspace.workspaceId, object.id);

    const moves = planReorder(rows, input.views, {
      find: (ref) => findViewRow(object, rows, ref),
      label: (row) => row.name,
      noun: `view of ${object.labelPlural}`,
      unknown: (ref) => noSuchView(object, rows, ref).message,
    });

    return await writeOrder(tx, workspace, { list: "views", objectId: object.id }, moves);
  });

  return { activityIds, ok: true };
};

export const undoViewOrder = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  moves: readonly Move[],
) =>
  await undoOrder(tx, workspace, await lockObjectViews(tx, workspace.workspaceId, objectId), {
    entryId,
    list: "views",
    moves,
    objectId,
  });

const VIEW_SNAPSHOT_KEYS = ["name", "position"] as const satisfies readonly (keyof ViewSnapshot)[];

const viewSnapshotOf = (row: ViewRow) => ({
  name: row.name,
  position: row.position,
});

export const undoViewUpdate = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  { after, before, viewId }: Extract<ConfigActivityBody, { kind: "view_updated" }>,
) => {
  const rows = await lockObjectViews(tx, workspace.workspaceId, objectId);
  const row = rows.find(({ id }) => id === viewId);

  if (!row) {
    throw notFound("That view was deleted since.");
  }

  const undone = undoneKeys(viewSnapshotOf(row), { after, before }, VIEW_SNAPSHOT_KEYS, "The view");
  await tx
    .update(views)
    .set(undone.after)
    .where(and(eq(views.workspaceId, workspace.workspaceId), eq(views.id, viewId)));

  return await logViewActivity(
    tx,
    workspace,
    objectId,
    { after: undone.after, before: undone.before, kind: "view_updated", viewId },
    entryId,
  );
};

/** Only the layers of people still in the workspace come back. */
export const undoViewDelete = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  { layers, view: deleted }: Extract<ConfigActivityBody, { kind: "view_deleted" }>,
) => {
  const rows = await lockObjectViews(tx, workspace.workspaceId, objectId);

  if (rows.some(({ id }) => id === deleted.id)) {
    throw conflict("That view is back already.");
  }

  const [creator] =
    deleted.createdByUserId === null
      ? []
      : await tx.select({ id: users.id }).from(users).where(eq(users.id, deleted.createdByUserId));

  await tx.insert(views).values({
    createdByUserId: creator?.id ?? null,
    id: deleted.id,
    name: deleted.name,
    objectId,
    position: deleted.position,
    workspaceId: workspace.workspaceId,
  });
  await restoreViewLayers(tx, workspace.workspaceId, deleted.id, layers);

  return await logViewActivity(
    tx,
    workspace,
    objectId,
    { kind: "view_created", name: deleted.name, viewId: deleted.id },
    entryId,
  );
};

export const viewConfigFor = async (
  workspace: ActingContext,
  viewId: string,
  objectId: string,
  fields: readonly FieldRow[],
) => {
  const [row, layers] = await Promise.all([
    requireViewRow(workspace.workspaceId, viewId),
    readLayers(db, workspace, viewTarget(viewId)),
  ]);

  if (row.objectId !== objectId) {
    throw badRequest("That view belongs to another object.");
  }

  return resolvedView(layers, fields).config;
};

/** The view as everyone sees it, nobody's own changes in it: what its public link shows. */
export const everyonesViewConfig = async (
  workspaceId: string,
  viewId: string,
  fields: readonly FieldRow[],
) => {
  const layers = await readLayers(db, { userId: null, workspaceId }, viewTarget(viewId));

  return everyonesView(layers.everyone, fields).config;
};
