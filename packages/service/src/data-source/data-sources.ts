import { randomUUID } from "node:crypto";

import type {
  AccessMode,
  CreateDataSourceInput,
  TestConnectionInput,
  TestConnectionResult,
  UpdateConnectionInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import type { ConnectionInput } from "@repo/contract/data-source/postgres-connection";
import { storedPartsOf } from "@repo/contract/data-source/postgres-connection";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, count, eq, isNotNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { scheduleBackground } from "../background";
import type { BridgeRoute } from "../bridge/bridge-session";
import { keepPasswordOnBridge } from "../bridge/bridged-source";
import { bridgeRoute, requireBridgeRef, sourceBridgesOf } from "../bridge/bridges";
import { testConnectionDetails } from "../postgres/open";
import { getPluginRegistry } from "../plugin/registry";
import { buildSample, dropSample, sampleAvailable } from "../sample/sample-database";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/procedure-access";
import type { DataSourceRow } from "../crm/dto";
import { toDataSource } from "../crm/dto";
import { badRequest, conflict, toClientError } from "../crm/errors";
import { requireDataSourceRef } from "../crm/metadata";
import {
  dataSourceNameTaken,
  freeName,
  NAME_INDEXES,
  violatesIndex,
  withNameIndex,
} from "../crm/names";
import { recordHealth } from "./source-health";
import { canOpenSecrets, evictSource, openSource, sealSecrets } from "./sources";
import { syncRecorded } from "./table-sync";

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

type SourceBridges = Awaited<ReturnType<typeof sourceBridgesOf>>;

const bridgeOfRow = (row: DataSourceRow, bridges: SourceBridges) =>
  row.bridgeId === null ? null : (bridges.get(row.bridgeId) ?? null);

const dto = async (row: DataSourceRow, workspace: WorkspaceContext) => {
  const [counts, bridges] = await Promise.all([
    countsOf(row.organizationId, row.id),
    sourceBridgesOf(row.organizationId),
  ]);

  return await toDataSource(
    row,
    counts(row.id),
    seesConnection(workspace),
    bridgeOfRow(row, bridges),
  );
};

export const listDataSources = async (workspace: WorkspaceContext) => {
  const [rows, counts, bridges] = await Promise.all([
    db.query.dataSource.findMany({
      orderBy: { createdAt: "asc" },
      where: { organizationId: workspace.organizationId },
    }),
    countsOf(workspace.organizationId),
    sourceBridgesOf(workspace.organizationId),
  ]);

  return {
    dataSources: await Promise.all(
      rows.map((row) =>
        toDataSource(row, counts(row.id), seesConnection(workspace), bridgeOfRow(row, bridges)),
      ),
    ),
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

const assertNameFree = async (organizationId: string, name: string, exceptId?: string) => {
  const existing = await db.query.dataSource.findFirst({
    columns: { id: true },
    where: { nameKey: nameKey(name), organizationId },
  });

  if (existing && existing.id !== exceptId) {
    throw dataSourceNameTaken(name);
  }
};

const storingName = <T>(name: string, write: () => Promise<T>) =>
  withNameIndex(NAME_INDEXES.dataSource, () => dataSourceNameTaken(name), write);

/**
 * The route through the bridge the details name, to their host and port as its computer reaches
 * them, or null to connect directly.
 */
export const routeOfDetails = async (
  workspace: WorkspaceContext,
  input: Pick<TestConnectionInput, "bridge" | "connection">,
  source?: { id: string | null; name: string },
) => {
  if (input.bridge === null) {
    return null;
  }

  const { row } = await requireBridgeRef(workspace.organizationId, input.bridge);

  return bridgeRoute(row, {
    id: source?.id ?? null,
    name: source?.name ?? "This database",
    host: input.connection.host,
    port: input.connection.port,
  }) satisfies BridgeRoute;
};

interface NewSource {
  accessMode: AccessMode;
  bridgeId: string | null;
  connection: ConnectionInput;
  name: string;
  sampleBuiltAt?: Date;
  schemas: string[];
}

const partsToStore = (input: ConnectionInput, bridgeId: string | null) => {
  const { connection, credentials } = storedPartsOf(input);

  return { connection, credentials: bridgeId === null ? credentials : {} };
};

const insertSource = async (organizationId: string, source: NewSource) => {
  const id = randomUUID();
  const { connection, credentials } = partsToStore(source.connection, source.bridgeId);

  const [row] = await db
    .insert(dataSource)
    .values({
      accessMode: source.accessMode,
      bridgeId: source.bridgeId,
      connection,
      id,
      name: source.name,
      nameKey: nameKey(source.name),
      organizationId,
      sampleBuiltAt: source.sampleBuiltAt,
      schemas: source.schemas,
      secrets: await sealSecrets(credentials, organizationId, id),
    })
    .returning();

  if (!row) {
    throw new Error("Inserting the data source returned no row.");
  }

  return row;
};

const browse = async (row: DataSourceRow) => {
  try {
    await syncRecorded(row);
  } catch (error) {
    if (!(toClientError(error) instanceof ORPCError)) {
      console.error("[data-sources] reading the tables of a new source", error);
    }
  }

  return (await db.query.dataSource.findFirst({ where: { id: row.id } })) ?? row;
};

export const createDataSource = async (
  workspace: WorkspaceContext,
  input: CreateDataSourceInput,
) => {
  await assertNameFree(workspace.organizationId, input.name);
  const bridge = await routeOfDetails(workspace, input, { id: null, name: input.name });
  assertConnects(await testConnectionDetails(input, bridge));

  const row = await storingName(input.name, () =>
    insertSource(workspace.organizationId, { ...input, bridgeId: bridge?.bridge.id ?? null }),
  );

  return { dataSource: await dto(await browse(row), workspace) };
};

const sampleRowOf = (organizationId: string) =>
  db.query.dataSource.findFirst({
    where: { organizationId, sampleBuiltAt: { isNotNull: true } },
  });

const coverRebuild = async (organizationId: string, builtAt: Date) => {
  const [raced] = await db
    .update(dataSource)
    .set({ sampleBuiltAt: sql`greatest(${dataSource.sampleBuiltAt}, ${builtAt})` })
    .where(and(eq(dataSource.organizationId, organizationId), isNotNull(dataSource.sampleBuiltAt)))
    .returning();

  return raced ?? null;
};

/**
 * One per workspace: asking again, or racing another call, returns the one it has. Its presets
 * come with the sync that creates its objects (`prepareFirstObjects`), whichever sync that is.
 */
export const createSample = async (workspace: WorkspaceContext) => {
  const { organizationId } = workspace;
  const existing = await sampleRowOf(organizationId);

  if (existing) {
    return { dataSource: await dto(existing, workspace) };
  }

  const [sample] = getPluginRegistry().samples;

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
    row = await storingName(name, () =>
      insertSource(organizationId, {
        accessMode: "schema_write",
        bridgeId: null,
        connection: { ...built.connection, password: built.password },
        name,
        sampleBuiltAt: built.builtAt,
        schemas: [built.schema],
      }),
    );
  } catch (error) {
    const raced = violatesIndex(error, SAMPLE_INDEX)
      ? await coverRebuild(organizationId, built.builtAt)
      : null;

    if (raced) {
      return { dataSource: await dto(raced, workspace) };
    }

    throw error;
  }

  return { dataSource: await dto(await browse(row), workspace) };
};

const settingsAfter = async (
  row: DataSourceRow,
  input: UpdateDataSourceInput & Pick<UpdateConnectionInput, "accessMode">,
) => {
  const { accessMode, name, schemas } = input;

  if (name !== undefined && name !== row.name) {
    await assertNameFree(row.organizationId, name, row.id);
  }

  return { accessMode, name, nameKey: name === undefined ? undefined : nameKey(name), schemas };
};

const saveSource = async (
  workspace: WorkspaceContext,
  row: DataSourceRow,
  changes: Partial<typeof dataSource.$inferInsert>,
) => {
  const [updated] = await storingName(changes.name ?? row.name, () =>
    db
      .update(dataSource)
      .set({ ...changes, updatedAt: sql`now()` })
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

  return await browse(after);
};

export const updateDataSource = async (
  workspace: WorkspaceContext,
  input: UpdateDataSourceInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const updated = await saveSource(workspace, row, await settingsAfter(row, input));

  return { dataSource: await dto(await resyncedAfter(row, updated), workspace) };
};

export const updateConnection = async (
  workspace: WorkspaceContext,
  input: UpdateConnectionInput,
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const settings = await settingsAfter(row, input);

  const bridge = await routeOfDetails(workspace, input, {
    id: row.id,
    name: settings.name ?? row.name,
  });

  const checked = await testConnectionDetails(
    {
      accessMode: settings.accessMode ?? row.accessMode,
      connection: input.connection,
      schemas: settings.schemas ?? row.schemas,
    },
    bridge,
  );

  assertConnects(checked);
  const { connection, credentials } = partsToStore(input.connection, bridge?.bridge.id ?? null);

  const updated = await saveSource(workspace, row, {
    ...settings,
    bridgeId: bridge?.bridge.id ?? null,
    connection,
    secretVersion: row.secretVersion + 1,
    secrets: await sealSecrets(credentials, workspace.organizationId, row.id),
  });

  await recordHealth(updated, { kind: "checked", result: checked });
  evictSource(row);

  return { dataSource: await dto(await browse(updated), workspace) };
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

export const testDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.organizationId, ref);

  if (!(await canOpenSecrets(row))) {
    return {
      kind: "auth",
      message: "The stored credentials can't be read anymore. Enter them again.",
      ok: false,
    } satisfies TestConnectionResult;
  }

  const handle = await openSource(row);
  const result = await handle.reader.test(row.schemas);

  if (result.ok || result.kind !== "bridge_offline") {
    await recordHealth(row, { kind: "checked", result });
  }

  return result;
};

/**
 * Gives a local source's computer the password its database asks for, then tests it there and
 * records how that went. Nothing of it is stored here.
 */
export const saveSourcePassword = async (
  workspace: WorkspaceContext,
  input: { dataSource: string; password: string },
) => {
  const row = await requireConnected(workspace, input.dataSource);
  const handle = await openSource(row);

  if (handle.kind !== "bridged") {
    throw badRequest(
      `${row.name} is in the cloud: its password is changed with its connection, in its settings.`,
    );
  }

  await keepPasswordOnBridge(handle.route, handle.begin.login, input.password);
  const result = await handle.reader.test(row.schemas);
  await recordHealth(row, { kind: "checked", result });
  const after = await requireDataSourceRef(db, workspace.organizationId, row.id);

  return { dataSource: await dto(result.ok ? await browse(after) : after, workspace) };
};

export const syncDataSourceRef = async (workspace: WorkspaceContext, ref: string) =>
  await syncRecorded(await requireDataSourceRef(db, workspace.organizationId, ref));
