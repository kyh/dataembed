// Credentials are sealed apart from the settings and never leave the server (`toDataSource` reports
// only `secretsSet`, and in `health` whether they can still be read). A new connection always comes
// with its credentials: stored ones are never sent to a host other than the one they were entered
// for.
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
import { recordHealth } from "./source-health";
import { canOpenSecrets } from "./source-handles";
import { evictSource, openSource, sealSecrets, testConnection } from "./sources";
import { syncRecorded } from "./table-sync";

/** One sample per workspace: the partial unique index on `data_source.sample_built_at`. */
const SAMPLE_INDEX = "data_source_org_sample_idx";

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

const seesConnection = (workspace: WorkspaceContext) => ({
  connection: hasScope(workspace, "admin"),
});

const dto = async (row: DataSourceRow, workspace: WorkspaceContext): Promise<DataSource> => {
  const counts = await countsOf(row.organizationId, row.id);
  return toDataSource(row, counts(row.id), seesConnection(workspace));
};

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

export const getDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  return { dataSource: await dto(row, workspace) };
};

const requireConnected = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  if (row.sampleBuiltAt !== null) {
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

/** Checked before the connection is tested; a concurrent writer meets the unique `name_key` index. */
const assertNameFree = async (organizationId: string, name: string, exceptId?: string) => {
  const existing = await db.query.dataSource.findFirst({
    columns: { id: true },
    where: { nameKey: nameKey(name), organizationId },
  });
  if (existing && existing.id !== exceptId) {
    throw dataSourceNameTaken(name);
  }
};

const storingName = async <T>(name: string, write: () => Promise<T>) => {
  try {
    return await write();
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.dataSource) ? dataSourceNameTaken(name) : error;
  }
};

interface NewSource {
  accessMode: AccessMode;
  connection: ConnectionInput;
  name: string;
  sampleBuiltAt?: Date;
  schemas: string[];
}

const insertSource = async (organizationId: string, source: NewSource) => {
  const id = randomUUID();
  const { connection, credentials } = storedPartsOf(source.connection);
  const [row] = await db
    .insert(dataSource)
    .values({
      accessMode: source.accessMode,
      connection,
      id,
      name: source.name,
      nameKey: nameKey(source.name),
      organizationId,
      sampleBuiltAt: source.sampleBuiltAt,
      schemas: source.schemas,
      secrets: sealSecrets(credentials, organizationId, id),
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the data source returned no row.");
  }
  return row;
};

const syncs = async (row: DataSourceRow) => {
  try {
    await syncRecorded(row);
    return true;
  } catch (error) {
    if (!(toClientError(error) instanceof ORPCError)) {
      console.error("[data-sources] reading the tables of a new source", error);
    }
    return false;
  }
};

/** A failed sync leaves the source connected, the failure in its health, so it can be synced again. */
const browse = async (row: DataSourceRow) => {
  const synced = await syncs(row);
  const reread = await db.query.dataSource.findFirst({ where: { id: row.id } });
  return { row: reread ?? row, synced };
};

export const createDataSource = async (
  workspace: WorkspaceContext,
  input: CreateDataSourceInput,
) => {
  await assertNameFree(workspace.organizationId, input.name);
  assertConnects(await testConnection(input));
  const row = await storingName(input.name, () => insertSource(workspace.organizationId, input));
  const { row: browsed } = await browse(row);
  return { dataSource: await dto(browsed, workspace) };
};

const sampleRowOf = (organizationId: string) =>
  db.query.dataSource.findFirst({
    where: { organizationId, sampleBuiltAt: { isNotNull: true } },
  });

/** One per workspace: asking again, or racing another call, returns the one it has. */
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
      sampleBuiltAt: new Date(),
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
  if (browsed.synced) {
    await applySamplePresets(browsed.row, sample);
  }
  return { dataSource: await dto(browsed.row, workspace) };
};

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

// A connection saved since `row` was read is CONFLICT too: writing its version would keep alive the
// pool opened under it, on the settings this save replaces.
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

const resyncedAfter = async (before: DataSourceRow, after: DataSourceRow) => {
  if (before.schemas.join("\u0000") === after.schemas.join("\u0000")) {
    return after;
  }
  const { row } = await browse(after);
  return row;
};

export const updateDataSource = async (
  workspace: WorkspaceContext,
  input: UpdateDataSourceInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const updated = await saveSource(workspace, row, await settingsAfter(row, input));
  return { dataSource: await dto(await resyncedAfter(row, updated), workspace) };
};

// All or nothing. The new connection is tested, with the access it will have, before anything is
// saved; credentials always come with it, as stored ones never go to another host. It is always
// synced: another host or user can mean other tables and privileges, and the sync's claim replaces
// any taken on the old connection, whose outcome the new secret version drops.
export const updateConnection = async (
  workspace: WorkspaceContext,
  input: UpdateConnectionInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const settings = await settingsAfter(row, input);
  const checked = await testConnection({
    accessMode: settings.accessMode,
    connection: input.connection,
    schemas: settings.schemas,
  });
  assertConnects(checked);
  const { connection, credentials } = storedPartsOf(input.connection);
  const updated = await saveSource(workspace, row, {
    ...settings,
    connection,
    secretVersion: row.secretVersion + 1,
    secrets: sealSecrets(credentials, workspace.organizationId, row.id),
  });
  await recordHealth(updated, { kind: "checked", result: checked });
  // What the old settings opened; the next call opens anew under the new secret version.
  evictSource(row);
  const { row: browsed } = await browse(updated);
  return { dataSource: await dto(browsed, workspace) };
};

/** A failed drop leaves the sample's schema and role for the next build, which replaces them. */
export const releaseSource = (row: DataSourceRow) => {
  evictSource(row);
  const builtBy = row.sampleBuiltAt;
  if (builtBy !== null) {
    scheduleBackground(
      () => dropSample(row.organizationId, builtBy),
      `drop the sample of workspace ${row.organizationId}`,
    );
  }
};

/** A database people connected is untouched; the sample is dropped. */
export const deleteDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  await db
    .delete(dataSource)
    .where(and(eq(dataSource.organizationId, workspace.organizationId), eq(dataSource.id, row.id)));
  releaseSource(row);
  return { deleted: true };
};

// Unreadable credentials aren't recorded: the source's health says so until they're entered again.
export const testDataSource = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<TestConnectionResult> => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);
  if (!canOpenSecrets(row)) {
    return {
      kind: "auth",
      message: "The stored credentials can't be read anymore. Enter them again.",
      ok: false,
    };
  }
  const result = await openSource(row).reader.test(row.schemas);
  await recordHealth(row, { kind: "checked", result });
  return result;
};

export const syncDataSourceRef = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<DataSourceSync> =>
  await syncRecorded(await requireDataSourceRef(db, workspace.organizationId, ref));
