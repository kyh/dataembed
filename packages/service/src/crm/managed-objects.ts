/**
 * Objects and columns on the workspace's managed source: each object is a real table in the
 * `ws_…` schema, each column-stored attribute a real column. DDL runs through the managed schema
 * manager (idempotent, advisory-locked) on its own connection; the metadata rows are written
 * with the caller's executor, so bootstrap and the API share this code.
 */
import type { AttributeConfig, CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { and, eq } from "@repo/db";
import { crmObject } from "@repo/db/drizzle-schema";

import {
  createManagedSchemaManager,
  MANAGED_COLUMN_TYPES,
} from "../datasource/managed/schema-manager";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { badRequest, conflict, isUniqueViolation, toClientError } from "./errors";
import type { FieldTypeDefinition } from "./field-types";
import { getRegisteredFieldType, parseAttributeConfig } from "./field-types";
import type { NewAttributeRow } from "./metadata-store";
import {
  attributeSlugsOf,
  insertAttributeRow,
  insertAttributeRows,
  insertObjectRow,
  nextAttributePosition,
  nextObjectPosition,
  objectSlugsOf,
} from "./metadata-store";
import { fieldLabelTaken, NAME_INDEXES, objectNameTaken, violatesIndex } from "./names";
import { POSTGRES_SYSTEM_COLUMNS, toSlug, uniqueSlug } from "./slugs";
import { insertDefaultView } from "./views";

export const schemaManager = createManagedSchemaManager();

/** The managed schema of a managed data source row. */
const managedSchemaOf = (source: DataSourceRow) => {
  if (source.kind !== "managed" || !source.managedSchema) {
    throw badRequest("This is not the workspace's managed data source.");
  }
  return source.managedSchema;
};

/** Runs DDL, translating data-source failures for clients. */
const ddl = async <T>(work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw toClientError(error);
  }
};

/**
 * The table or column a new object or attribute would get already exists: another request
 * created it a moment ago (its metadata may not be committed yet). The caller picks another slug
 * or reports a conflict; the existing table or column is never touched.
 */
export class ManagedNameTakenError extends Error {
  readonly slug: string;

  constructor(slug: string) {
    super(`"${slug}" is already taken in the workspace database.`);
    this.name = "ManagedNameTakenError";
    this.slug = slug;
  }
}

/** Whether a create failed because its slug was claimed concurrently (worth one retry). */
export const isSlugTaken = (cause: unknown) =>
  cause instanceof ManagedNameTakenError || isUniqueViolation(cause);

/** Best-effort rollback of DDL whose metadata write failed; the original error wins. */
const undoDdl = async (work: () => Promise<void>) => {
  try {
    await work();
  } catch (error) {
    console.error("[crm] could not undo managed DDL", error);
  }
};

/** Column metadata for a managed column of `definition`'s type. */
const managedColumnOf = (definition: FieldTypeDefinition, column: string) => {
  if (!definition.managedColumn) {
    throw badRequest(`${definition.label} values can't be stored in a column.`);
  }
  const { isArray, pgType } = MANAGED_COLUMN_TYPES[definition.managedColumn];
  return {
    columnName: column,
    ddlType: definition.managedColumn,
    isArray,
    pgType,
    storage: "column" as const,
  };
};

/**
 * For a managed `record_reference`: the target object (a managed object of the same source) and
 * the config pointing this column at its `id`.
 */
const managedReferenceTarget = async (
  executor: DbExecutor,
  source: DataSourceRow,
  targetObjectId: string | undefined,
  column: string,
) => {
  if (!targetObjectId) {
    throw badRequest("A reference needs a target object (config.reference.targetObject).");
  }
  const [target] = await executor
    .select()
    .from(crmObject)
    .where(
      and(eq(crmObject.organizationId, source.organizationId), eq(crmObject.id, targetObjectId)),
    )
    .limit(1);
  if (!target || target.dataSourceId !== source.id) {
    throw badRequest("References on managed objects must point at another managed object.");
  }
  const reference = { columns: [column], targetColumns: ["id"], targetObjectId: target.id };
  return { config: { reference }, target };
};

export interface ManagedColumnOptions {
  /**
   * Take over a column that already exists (bootstrap re-running over tables a rolled-back
   * attempt left). Otherwise an existing column means the slug is taken.
   */
  adoptExisting?: boolean;
  /** The type's config; a reference's comes from `referenceTo`. */
  config: ColumnConfig;
  description: string | null;
  label: string;
  object: ObjectRow;
  position: number;
  /** For a `record_reference`: the id of the managed object it points at. */
  referenceTo?: string;
  slug: string;
  source: DataSourceRow;
  type: FieldTypeDefinition;
}

/**
 * Adds a column-stored attribute to a managed object: `ALTER TABLE … ADD COLUMN` (with a foreign
 * key for references), then the attribute row. If the row can't be written, the column is
 * dropped again — only when this call created it. A column that already exists is someone
 * else's: `ManagedNameTakenError` (unless `adoptExisting`).
 */
export const addManagedColumnAttribute = async (
  executor: DbExecutor,
  options: ManagedColumnOptions,
): Promise<AttributeRow> => {
  const schema = managedSchemaOf(options.source);
  const column = managedColumnOf(options.type, options.slug);
  let config: AttributeConfig;
  let references: { column: string; schema: string; table: string } | null = null;
  if (options.type.type === "record_reference") {
    const resolved = await managedReferenceTarget(
      executor,
      options.source,
      options.referenceTo,
      options.slug,
    );
    ({ config } = resolved);
    references = { column: "id", schema, table: resolved.target.sourceTable };
  } else {
    config = parseAttributeConfig(options.type, options.config);
  }
  const table = options.object.sourceTable;
  const { created } = await ddl(() =>
    schemaManager.addColumn({
      column: column.columnName,
      ddlType: column.ddlType,
      references,
      schema,
      table,
    }),
  );
  if (!created && !options.adoptExisting) {
    throw new ManagedNameTakenError(options.slug);
  }
  try {
    return await insertAttributeRow(executor, {
      columnName: column.columnName,
      config,
      description: options.description,
      isArray: column.isArray,
      label: options.label,
      objectId: options.object.id,
      organizationId: options.object.organizationId,
      pgType: column.pgType,
      position: options.position,
      slug: options.slug,
      storage: column.storage,
      type: options.type.type,
    });
  } catch (error) {
    if (created) {
      await undoDdl(() => schemaManager.dropColumn({ column: column.columnName, schema, table }));
    }
    if (violatesIndex(error, NAME_INDEXES.field)) {
      throw fieldLabelTaken(options.object.labelPlural, options.label);
    }
    throw isUniqueViolation(error) ? new ManagedNameTakenError(options.slug) : error;
  }
};

/** A config without a reference: a managed reference names its target (`referenceTo`). */
export type ColumnConfig = Omit<AttributeConfig, "reference">;

/** A core attribute to create along with a managed object. */
export interface ManagedAttributeSpec {
  config?: ColumnConfig;
  description?: string;
  label: string;
  /** Becomes the object's label attribute (the record's name). */
  isLabel?: boolean;
  /** For a `record_reference`: the id of the managed object it points at. */
  referenceTo?: string;
  slug?: string;
  type: CoreAttributeType;
}

export interface CreateManagedObjectOptions {
  /**
   * Take over a table (and columns) that already exist: bootstrap, which holds a workspace lock,
   * re-running over what a rolled-back attempt left. Otherwise an existing table means the slug
   * is taken (`ManagedNameTakenError`).
   */
  adoptExisting?: boolean;
  attributes: readonly ManagedAttributeSpec[];
  createdBy: string | null;
  description: string | null;
  icon: string;
  labelPlural: string;
  labelSingular: string;
  /** Explicit slug (CONFLICT when taken); derived from the plural label otherwise. */
  slug?: string;
  /** Slugs a derived slug must avoid besides those in use (claimed by a concurrent create). */
  skipSlugs?: ReadonlySet<string>;
  source: DataSourceRow;
}

const systemBase = (object: ObjectRow) => ({
  isNullable: false,
  isReadOnly: true,
  isSystem: true,
  objectId: object.id,
  organizationId: object.organizationId,
  storage: "column" as const,
});

/** The hidden `id` key, first in the attribute order. */
const keyAttribute = (object: ObjectRow): NewAttributeRow => ({
  ...systemBase(object),
  columnName: "id",
  isHidden: true,
  isPrimaryKey: true,
  label: "Record ID",
  pgType: MANAGED_COLUMN_TYPES.uuid.pgType,
  position: 0,
  slug: "id",
  type: "text",
});

/** `created_at` / `updated_at`, after the object's initial attributes. */
const timestampAttributes = (object: ObjectRow, position: number): NewAttributeRow[] =>
  [
    { column: "created_at", label: "Created" },
    { column: "updated_at", label: "Updated" },
  ].map(({ column, label }, index) => ({
    ...systemBase(object),
    columnName: column,
    label,
    pgType: MANAGED_COLUMN_TYPES.timestamptz.pgType,
    position: position + index,
    slug: column,
    type: "timestamp",
  }));

const fieldTypeOf = (type: CoreAttributeType) => {
  const definition = getRegisteredFieldType(type);
  if (!definition) {
    throw new Error(`Core field type "${type}" is not registered.`);
  }
  return definition;
};

const writeManagedObjectRows = async (
  executor: DbExecutor,
  options: CreateManagedObjectOptions,
  table: { schema: string; slug: string },
) => {
  const { source } = options;
  const object = await insertObjectRow(executor, {
    canDelete: true,
    canInsert: true,
    canUpdate: true,
    dataSourceId: source.id,
    description: options.description,
    icon: options.icon,
    labelPlural: options.labelPlural,
    labelSingular: options.labelSingular,
    organizationId: source.organizationId,
    origin: "managed",
    position: await nextObjectPosition(executor, source.organizationId),
    primaryKey: ["id"],
    relationKind: "table",
    slug: table.slug,
    sourceSchema: table.schema,
    sourceTable: table.slug,
  });

  const attributes = await insertAttributeRows(executor, [keyAttribute(object)]);
  const takenAttributeSlugs = new Set(["id", "created_at", "updated_at"]);
  let labelAttributeId: string | null = null;
  for (const spec of options.attributes) {
    const attributeSlug = uniqueSlug(spec.slug ?? toSlug(spec.label, "field"), takenAttributeSlugs);
    takenAttributeSlugs.add(attributeSlug);
    const row = await addManagedColumnAttribute(executor, {
      adoptExisting: options.adoptExisting,
      config: spec.config ?? {},
      description: spec.description ?? null,
      label: spec.label,
      object,
      position: attributes.length,
      referenceTo: spec.referenceTo,
      slug: attributeSlug,
      source,
      type: fieldTypeOf(spec.type),
    });
    attributes.push(row);
    if (spec.isLabel) {
      labelAttributeId = row.id;
    }
  }
  attributes.push(
    ...(await insertAttributeRows(executor, timestampAttributes(object, attributes.length))),
  );

  const [labelled] = await executor
    .update(crmObject)
    .set({ labelAttributeId })
    .where(eq(crmObject.id, object.id))
    .returning();
  await insertDefaultView(executor, {
    createdBy: options.createdBy,
    labelPlural: options.labelPlural,
    objectId: object.id,
    organizationId: source.organizationId,
  });
  return { attributes, object: labelled ?? object };
};

/**
 * Creates a managed object: its table (id, created_at, updated_at), the object row, the system
 * attributes, the given attributes as columns, the label attribute and the default view. When a
 * metadata write fails the new table is dropped again — only when this call created it.
 */
export const createManagedObject = async (
  executor: DbExecutor,
  options: CreateManagedObjectOptions,
) => {
  const schema = managedSchemaOf(options.source);
  const takenObjectSlugs = await objectSlugsOf(executor, options.source.organizationId);
  if (options.slug && takenObjectSlugs.has(options.slug)) {
    throw conflict(`Another object already uses the slug "${options.slug}".`);
  }
  const slug =
    options.slug ??
    uniqueSlug(
      toSlug(options.labelPlural, "object"),
      new Set([...takenObjectSlugs, ...(options.skipSlugs ?? [])]),
    );
  const { created } = await ddl(() => schemaManager.createTable({ schema, table: slug }));
  if (!created && !options.adoptExisting) {
    throw new ManagedNameTakenError(slug);
  }
  try {
    return await writeManagedObjectRows(executor, options, { schema, slug });
  } catch (error) {
    if (created) {
      await undoDdl(() => schemaManager.dropTable({ schema, table: slug }));
    }
    if (violatesIndex(error, NAME_INDEXES.object)) {
      throw objectNameTaken(options.labelPlural);
    }
    // A brand-new object's own rows can't collide with each other: the slug was claimed.
    throw isUniqueViolation(error) ? new ManagedNameTakenError(slug) : error;
  }
};

/** The CONFLICT for an attribute slug another field of the object already uses. */
export const attributeSlugConflict = (object: ObjectRow, slug: string) =>
  conflict(`Another field on ${object.labelPlural} already uses "${slug}".`);

/**
 * Next free attribute slug and position for an object. A derived slug also avoids `skipSlugs`
 * (claimed by a concurrent create) and, on managed objects, Postgres system column names.
 */
export const attributeSlotFor = async (
  executor: DbExecutor,
  object: ObjectRow,
  label: string,
  slug: string | undefined,
  skipSlugs: ReadonlySet<string> = new Set(),
) => {
  const taken = await attributeSlugsOf(executor, object.organizationId, object.id);
  if (slug && taken.has(slug)) {
    throw attributeSlugConflict(object, slug);
  }
  const reserved = object.origin === "managed" ? POSTGRES_SYSTEM_COLUMNS : new Set<string>();
  if (slug && reserved.has(slug)) {
    throw badRequest(`${slug} is reserved by Postgres.`);
  }
  return {
    position: await nextAttributePosition(executor, object.organizationId, object.id),
    slug:
      slug ?? uniqueSlug(toSlug(label, "field"), new Set([...taken, ...skipSlugs, ...reserved])),
  };
};

/**
 * Drops a managed object's table and the managed reference columns pointing at it (other
 * tables of the schema), in one DDL transaction.
 */
export const dropManagedObject = (
  object: ObjectRow,
  referenceColumns: readonly { column: string; table: string }[],
) =>
  ddl(() =>
    schemaManager.dropObject({
      referenceColumns,
      schema: object.sourceSchema,
      table: object.sourceTable,
    }),
  );

/** Drops a managed attribute's column. */
export const dropManagedColumn = (object: ObjectRow, column: string) =>
  ddl(() =>
    schemaManager.dropColumn({ column, schema: object.sourceSchema, table: object.sourceTable }),
  );
