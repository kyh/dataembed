/**
 * Data sources: the Postgres databases a workspace connects, and its sample. Connecting tests
 * first, stores the settings (`connection`) apart from the credentials, which are sealed
 * (AES-256-GCM, bound to the row) and never leave the server — every response goes through
 * `toDataSource`, which reports only `secretsSet` — then reads its tables, each one an object.
 * A new connection always comes with its credentials (`updateConnection`): stored ones are never
 * sent to a host other than the one they were entered for. Changing the connection bumps
 * `secret_version`, retiring the old pool. Sources are named by id or name.
 */
import { randomUUID } from "node:crypto";

import type {
  AccessMode,
  CreateDataSourceInput,
  DataSource,
  DataSourceSync,
  TestConnectionResult,
  UpdateConnectionInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import type { ConnectionInput } from "@repo/contract/data-source/postgres-connection";
import { storedPartsOf } from "@repo/contract/data-source/postgres-connection";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, count, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import type { RegistryOptions } from "../plugins/registry";
import { registryOf } from "../plugins/registry";
import { buildSample, dropSample, sampleAvailable } from "../sample/sample-database";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import type { DataSourceRow } from "./dto";
import { toDataSource } from "./dto";
import { badRequest, conflict, toClientError } from "./errors";
import { requireDataSourceRef } from "./metadata";
import { dataSourceNameTaken, freeName, NAME_INDEXES, violatesIndex } from "./names";
import { applySamplePresets } from "./sample-presets";
import { canOpenSecrets } from "./source-handles";
import { evictSource, openSource, sealSecrets, testConnection } from "./sources";
import { syncDataSource } from "./table-sync";

/** One sample per workspace: the partial unique index on `data_source.sample_reset_at`. */
const SAMPLE_INDEX = "data_source_org_sample_idx";

/** Per data source of the workspace (or only the source `only`): how many objects it has. */
const countsOf = async (organizationId: string, only?: string) => {
  const objects = await db
    .select({ dataSourceId: crmObject.dataSourceId, total: count() })
    .from(crmObject)
    .where(
      and(
        eq(crmObject.organizationId, organizationId),
        only === undefined ? undefined : eq(crmObject.dataSourceId, only),
      ),
    )
    .groupBy(crmObject.dataSourceId);
  const objectCounts = new Map(objects.map((row) => [row.dataSourceId, row.total]));
  return (dataSourceId: string) => ({ objects: objectCounts.get(dataSourceId) ?? 0 });
};

/**
 * Whether the caller may see where data sources connect: whoever may replace a connection, a call
 * with the admin scope (only owners and admins reach it).
 */
const seesConnection = (workspace: WorkspaceContext) => ({
  connection: hasScope(workspace, "admin"),
});

const dto = async (row: DataSourceRow, workspace: WorkspaceContext): Promise<DataSource> => {
  const counts = await countsOf(row.organizationId, row.id);
  return toDataSource(row, counts(row.id), seesConnection(workspace));
};

/** The workspace's data sources; connection fields as `seesConnection` allows. */
export const listDataSources = async (workspace: WorkspaceContext) => {
  const [rows, counts] = await Promise.all([
    db.query.dataSource.findMany({
      orderBy: { createdAt: "asc" },
      where: { organizationId: workspace.organizationId },
    }),
    countsOf(workspace.organizationId),
  ]);
  return {
    dataSources: rows.map((row) => toDataSource(row, counts(row.id), seesConnection(workspace))),
    sample: { available: sampleAvailable() },
  };
};

/** One data source (by id or name); connection fields as `seesConnection` allows. */
export const getDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  return { dataSource: await dto(row, workspace) };
};

/**
 * A source people connected (by id or name); BAD_REQUEST for the sample, which dataembed
 * manages.
 */
const requireConnected = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  if (row.sampleResetAt !== null) {
    throw badRequest(
      "The sample database is managed by dataembed: its connection and settings can't be changed.",
    );
  }
  return row;
};

const assertConnects = (result: TestConnectionResult) => {
  if (!result.ok) {
    throw new ORPCError("BAD_REQUEST", { data: { kind: result.kind }, message: result.message });
  }
};

/**
 * CONFLICT when another source of the workspace has the name (as names compare, `names.ts`):
 * checked before the connection is tested, and enforced against a concurrent writer by the
 * unique index on `name_key` (`storingName`).
 */
const assertNameFree = async (organizationId: string, name: string, exceptId?: string) => {
  const existing = await db.query.dataSource.findFirst({
    columns: { id: true },
    where: { nameKey: nameKey(name), organizationId },
  });
  if (existing && existing.id !== exceptId) {
    throw dataSourceNameTaken(name);
  }
};

/** Runs a write that stores `name`, turning a concurrent writer's taking it into CONFLICT. */
const storingName = async <T>(name: string, write: () => Promise<T>) => {
  try {
    return await write();
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.dataSource) ? dataSourceNameTaken(name) : error;
  }
};

/** What `insertSource` stores: a tested connection, and for the sample when it was built. */
interface NewSource {
  accessMode: AccessMode;
  connection: ConnectionInput;
  name: string;
  sampleResetAt?: Date;
  schemas: string[];
}

const insertSource = async (organizationId: string, source: NewSource) => {
  const id = randomUUID();
  const { connection, credentials } = storedPartsOf(source.connection);
  const [row] = await db
    .insert(dataSource)
    .values({
      accessMode: source.accessMode,
      checkedAt: new Date(),
      connection,
      id,
      name: source.name,
      nameKey: nameKey(source.name),
      organizationId,
      sampleResetAt: source.sampleResetAt,
      schemas: source.schemas,
      secrets: sealSecrets(credentials, organizationId, id),
      status: "ok",
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the data source returned no row.");
  }
  return row;
};

/**
 * Reads a source's tables, each one an object (`syncDataSource`). A sync that fails leaves the
 * source connected, with what went wrong as its last error, so the person can sync it again.
 */
const browse = async (row: DataSourceRow): Promise<DataSourceRow> => {
  try {
    await syncDataSource(row);
    return row;
  } catch (error) {
    const failure = toClientError(error);
    if (!(failure instanceof ORPCError)) {
      console.error("[data-sources] reading the tables of a new source", error);
    }
    const message =
      failure instanceof ORPCError
        ? failure.message
        : "Its tables couldn't be read. Sync it to try again.";
    const [failed] = await db
      .update(dataSource)
      .set({ lastError: message, status: "error" })
      .where(eq(dataSource.id, row.id))
      .returning();
    return failed ?? row;
  }
};

/** Connects a database: test, store its settings with its credentials sealed, read its tables. */
export const createDataSource = async (
  workspace: WorkspaceContext,
  input: CreateDataSourceInput,
) => {
  await assertNameFree(workspace.organizationId, input.name);
  assertConnects(await testConnection(input));
  const row = await storingName(input.name, () => insertSource(workspace.organizationId, input));
  return { dataSource: await dto(await browse(row), workspace) };
};

const sampleRowOf = (organizationId: string) =>
  db.query.dataSource.findFirst({
    where: { organizationId, sampleResetAt: { isNotNull: true } },
  });

/**
 * Gives the workspace the sample database: builds it on the sample server (a schema and a role of
 * its own, from the first registered sample's SQL) and connects it as a source with schema
 * access, its tables browsed and presented as the sample says. A workspace has one: asking again,
 * or racing another call, returns the one it has. PRECONDITION_FAILED without a sample server.
 */
export const createSample = async (workspace: WorkspaceContext, options: RegistryOptions = {}) => {
  const { organizationId } = workspace;
  const existing = await sampleRowOf(organizationId);
  if (existing) {
    return { dataSource: await dto(existing, workspace) };
  }
  const [sample] = registryOf(options).samples;
  if (!sample || !sampleAvailable()) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: "This server has no sample database.",
    });
  }
  const built = await buildSample(organizationId, sample.binding.sql);
  const names = await db.query.dataSource.findMany({
    columns: { nameKey: true },
    where: { organizationId },
  });
  const taken = new Set(names.map((row) => row.nameKey));
  const { name } = freeName(`${sample.declaration.title} sample`, taken, []);
  let row: DataSourceRow;
  try {
    row = await insertSource(organizationId, {
      accessMode: "schema_write",
      connection: { ...built.connection, password: built.password },
      name,
      sampleResetAt: new Date(),
      schemas: [built.schema],
    });
  } catch (error) {
    const raced = violatesIndex(error, SAMPLE_INDEX) ? await sampleRowOf(organizationId) : null;
    if (raced) {
      return { dataSource: await dto(raced, workspace) };
    }
    throw violatesIndex(error, NAME_INDEXES.dataSource) ? dataSourceNameTaken(name) : error;
  }
  const browsed = await browse(row);
  if (browsed.status === "ok") {
    await applySamplePresets(browsed, sample);
  }
  return { dataSource: await dto(browsed, workspace) };
};

/**
 * The name, schemas and access mode an update leaves a source with: each one `input` gives, else
 * the stored one. A new name another source has is CONFLICT (`assertNameFree`).
 */
const settingsAfter = async (
  row: DataSourceRow,
  input: UpdateDataSourceInput & Pick<UpdateConnectionInput, "accessMode">,
) => {
  const name = input.name ?? row.name;
  if (name !== row.name) {
    await assertNameFree(row.organizationId, name, row.id);
  }
  return {
    accessMode: input.accessMode ?? row.accessMode,
    name,
    nameKey: nameKey(name),
    schemas: input.schemas ?? row.schemas,
  };
};

/**
 * Saves `changes` on a connected source, a concurrent writer taking its name being CONFLICT. So is
 * a connection saved since `row` was read: writing the version it wrote would keep alive the pool
 * opened under that version, on the settings this save replaces.
 */
const saveSource = async (
  workspace: WorkspaceContext,
  row: DataSourceRow,
  changes: Partial<typeof dataSource.$inferInsert> & { name: string },
) => {
  const [updated] = await storingName(changes.name, () =>
    db
      .update(dataSource)
      .set(changes)
      .where(
        and(
          eq(dataSource.organizationId, workspace.organizationId),
          eq(dataSource.id, row.id),
          eq(dataSource.secretVersion, row.secretVersion),
        ),
      )
      .returning(),
  );
  if (!updated) {
    throw conflict(`"${row.name}" changed while this was saving, so nothing was saved. Try again.`);
  }
  return updated;
};

/** A saved source, its tables read again when the save changed which schemas it browses. */
const resyncedAfter = async (before: DataSourceRow, after: DataSourceRow) =>
  before.schemas.join("\u0000") === after.schemas.join("\u0000") ? after : await browse(after);

/**
 * Renames a connected source or changes its schemas (each call opens the source from the row).
 * The connection and its access mode change with `updateConnection`.
 */
export const updateDataSource = async (
  workspace: WorkspaceContext,
  input: UpdateDataSourceInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const updated = await saveSource(workspace, row, await settingsAfter(row, input));
  return { dataSource: await dto(await resyncedAfter(row, updated), workspace) };
};

/**
 * Points a connected source at a new connection (its settings, its credentials) or access mode,
 * with any of `updateDataSource`'s settings in the same save: all of it or nothing. The
 * credentials always come with it — stored ones are never sent to another host — and the new
 * connection is tested, with the access it will have, before anything is saved; then the
 * credentials are sealed, the secret version bumped and the old pool evicted.
 */
export const updateConnection = async (
  workspace: WorkspaceContext,
  input: UpdateConnectionInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const settings = await settingsAfter(row, input);
  assertConnects(
    await testConnection({
      accessMode: settings.accessMode,
      connection: input.connection,
      schemas: settings.schemas,
    }),
  );
  const { connection, credentials } = storedPartsOf(input.connection);
  const updated = await saveSource(workspace, row, {
    ...settings,
    checkedAt: new Date(),
    connection,
    lastError: null,
    secretVersion: row.secretVersion + 1,
    secrets: sealSecrets(credentials, workspace.organizationId, row.id),
    status: "ok",
  });
  // What the old settings opened; the next call opens anew under the new secret version.
  evictSource(row);
  return { dataSource: await dto(await resyncedAfter(row, updated), workspace) };
};

/**
 * Lets go of a deleted source: its pool, and for the sample its schema and role, dropped after
 * the response unless a sample was built since (a drop that fails leaves them for the next build,
 * which replaces them).
 */
export const releaseSource = (row: DataSourceRow) => {
  evictSource(row);
  const builtBy = row.sampleResetAt;
  if (builtBy !== null) {
    scheduleBackground(
      () => dropSample(row.organizationId, builtBy),
      `drop the sample of workspace ${row.organizationId}`,
    );
  }
};

/**
 * Disconnects a source: its objects, views and activity go; a database people connected is
 * untouched, and the sample is dropped.
 */
export const deleteDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  await db
    .delete(dataSource)
    .where(and(eq(dataSource.organizationId, workspace.organizationId), eq(dataSource.id, row.id)));
  releaseSource(row);
  return { deleted: true };
};

const recordCheck = async (row: DataSourceRow, result: TestConnectionResult) => {
  await db
    .update(dataSource)
    .set({
      checkedAt: new Date(),
      lastError: result.ok ? null : result.message,
      status: result.ok ? "ok" : "error",
    })
    .where(eq(dataSource.id, row.id));
};

/** Tests a stored source's connection; credentials that no longer open are a failed test. */
const testStored = async (row: DataSourceRow): Promise<TestConnectionResult> => {
  if (!canOpenSecrets(row)) {
    return {
      kind: "auth",
      message: "The stored credentials can't be read anymore. Enter them again.",
      ok: false,
    };
  }
  return await openSource(row).reader.test(row.schemas);
};

/** Tests a stored source's connection (by id or name), recording the outcome on it. */
export const testDataSource = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<TestConnectionResult> => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  const result = await testStored(row);
  await recordCheck(row, result);
  return result;
};

/** Reads a source's tables again (by id or name): see `syncDataSource`. */
export const syncDataSourceRef = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<DataSourceSync> =>
  await syncDataSource(await requireDataSourceRef(db, workspace.organizationId, ref));
