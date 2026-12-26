import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type {
  AccessMode,
  ConnectDataSourceInput,
  DemoSummary,
  TestConnectionInput,
  TestConnectionResult,
  UpdateConnectionInput,
  UpdateDataSourceInput,
} from "@repo/contract/data-source/data-source-schema";
import { DEFAULT_ACCESS_MODE } from "@repo/contract/data-source/data-source-schema";
import type { ConnectionInput } from "@repo/contract/data-source/postgres-connection";
import { storedPartsOf } from "@repo/contract/data-source/postgres-connection";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, asc, count, eq, isNotNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources, DEMO_INDEX, NAME_INDEXES, objects } from "@repo/db/drizzle-schema";

import { scheduleBackground } from "../background.ts";
import type { BridgeRoute } from "../bridge/bridge-session.ts";
import { keepPasswordOnBridge } from "../bridge/bridged-source.ts";
import { bridgeRoute, requireBridgeRef, sourceBridgesOf } from "../bridge/bridges.ts";
import { buildDemo, dropDemo } from "../demo/demo-database.ts";
import { demoOfSource } from "../demo/demo-template.ts";
import { badRequest, conflict, toClientError } from "../errors.ts";
import { dataSourceNameTaken, freeName, violatesIndex, withNameIndex } from "../names.ts";
import { loadFieldRowsByObject, requireDataSourceRef } from "../object/metadata.ts";
import type { RegisteredDemo } from "../plugin/registry.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { testConnectionDetails } from "../postgres/open.ts";
import { hasScope } from "../workspace/procedure-access.ts";
import type { OpenedWorkspace, WorkspaceContext } from "../workspace/workspace-context.ts";
import type { DataSourceRow } from "./data-source-dto.ts";
import { toDataSource } from "./data-source-dto.ts";
import { canOpenSecrets, sealSecrets } from "./secrets.ts";
import { evictSource, openSource } from "./source-handle.ts";
import { saveHealth } from "./source-health.ts";
import { syncRecorded } from "./table-sync.ts";

const countsOf = async (workspaceId: string, only?: string) => {
  const totals = await db
    .select({ dataSourceId: objects.dataSourceId, total: count() })
    .from(objects)
    .where(
      and(
        eq(objects.workspaceId, workspaceId),
        only === undefined ? undefined : eq(objects.dataSourceId, only),
      ),
    )
    .groupBy(objects.dataSourceId);

  const objectCounts = new Map(totals.map((row) => [row.dataSourceId, row.total]));

  return (dataSourceId: string) => ({ objects: objectCounts.get(dataSourceId) ?? 0 });
};

const seesConnection = (workspace: OpenedWorkspace) => ({
  connection: hasScope(workspace, "admin"),
});

type SourceBridges = Awaited<ReturnType<typeof sourceBridgesOf>>;

const bridgeOfRow = (row: DataSourceRow, bridges: SourceBridges) =>
  row.bridgeId === null ? null : (bridges.get(row.bridgeId) ?? null);

const dto = async (row: DataSourceRow, workspace: WorkspaceContext) => {
  const [counts, bridges] = await Promise.all([
    countsOf(row.workspaceId, row.id),
    sourceBridgesOf(row.workspaceId),
  ]);

  return await toDataSource(
    row,
    counts(row.id),
    seesConnection(workspace),
    bridgeOfRow(row, bridges),
  );
};

export const listDataSources = async (workspace: OpenedWorkspace) => {
  const [rows, counts, bridges] = await Promise.all([
    db.query.dataSources.findMany({
      orderBy: { createdAt: "asc" },
      where: { workspaceId: workspace.workspaceId },
    }),
    countsOf(workspace.workspaceId),
    sourceBridgesOf(workspace.workspaceId),
  ]);

  return {
    dataSources: await Promise.all(
      rows.map(
        async (row) =>
          await toDataSource(
            row,
            counts(row.id),
            seesConnection(workspace),
            bridgeOfRow(row, bridges),
          ),
      ),
    ),
    demos: demosOffered(),
  };
};

export const getDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, ref);

  return { dataSource: await dto(row, workspace) };
};

const requireConnected = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, ref);

  if (row.demoBuiltAt !== null) {
    throw badRequest(
      "A demo database is managed by dataembed: its connection and settings can't be changed.",
    );
  }

  return row;
};

const assertConnects = (result: TestConnectionResult) => {
  if (!result.ok) {
    throw new ORPCError("BAD_REQUEST", { data: { kind: result.kind }, message: result.message });
  }
};

const assertNameFree = async (workspaceId: string, name: string, exceptId?: string) => {
  const existing = await db.query.dataSources.findFirst({
    columns: { id: true },
    where: { nameKey: nameKey(name), workspaceId },
  });

  if (existing && existing.id !== exceptId) {
    throw dataSourceNameTaken(name);
  }
};

const storingName = async <T>(name: string, write: () => Promise<T>) =>
  await withNameIndex(NAME_INDEXES.dataSource, () => dataSourceNameTaken(name), write);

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

  const { row } = await requireBridgeRef(workspace.workspaceId, input.bridge);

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
  demoBuiltAt?: Date;
  schemas: string[];
}

const partsToStore = (input: ConnectionInput, bridgeId: string | null) => {
  const { connection, credentials } = storedPartsOf(input);

  return { connection, credentials: bridgeId === null ? credentials : {} };
};

const insertSource = async (workspaceId: string, source: NewSource) => {
  const id = randomUUID();
  const { connection, credentials } = partsToStore(source.connection, source.bridgeId);

  const [row] = await db
    .insert(dataSources)
    .values({
      accessMode: source.accessMode,
      bridgeId: source.bridgeId,
      connection,
      id,
      name: source.name,
      nameKey: nameKey(source.name),
      demoBuiltAt: source.demoBuiltAt,
      schemas: source.schemas,
      secrets: await sealSecrets(credentials, workspaceId, id),
      workspaceId,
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

  return (await db.query.dataSources.findFirst({ where: { id: row.id } })) ?? row;
};

const defaultSchemaOf = (source: DataSourceRow) =>
  source.demoBuiltAt === null ? "public" : (source.schemas[0] ?? "public");

/** Hidden tables and columns too, since SQL reads them; not one that's gone. */
export const listSourceTables = async (workspace: WorkspaceContext, ref: string) => {
  const source = await requireDataSourceRef(db, workspace.workspaceId, ref);

  const rows = await db
    .select({ id: objects.id, name: objects.sourceTable, schema: objects.sourceSchema })
    .from(objects)
    .where(
      and(
        eq(objects.workspaceId, workspace.workspaceId),
        eq(objects.dataSourceId, source.id),
        eq(objects.missing, false),
      ),
    )
    .orderBy(asc(objects.sourceSchema), asc(objects.sourceTable));

  const columns = await loadFieldRowsByObject(
    db,
    workspace.workspaceId,
    rows.map((row) => row.id),
  );

  return {
    defaultSchema: defaultSchemaOf(source),
    tables: rows.map(({ id, name, schema }) => ({
      columns: (columns.get(id) ?? []).filter(hasLiveColumn).map((column) => column.sourceColumn),
      name,
      schema,
    })),
  };
};

export const connectDataSource = async (
  workspace: WorkspaceContext,
  input: ConnectDataSourceInput,
) => {
  await assertNameFree(workspace.workspaceId, input.name);
  const bridge = await routeOfDetails(workspace, input, { id: null, name: input.name });
  assertConnects(await testConnectionDetails(input, bridge));

  const row = await storingName(
    input.name,
    async () =>
      await insertSource(workspace.workspaceId, { ...input, bridgeId: bridge?.bridge.id ?? null }),
  );

  return { dataSource: await dto(await browse(row), workspace) };
};

const demoRowOf = (workspaceId: string) =>
  db.query.dataSources.findFirst({
    where: { demoBuiltAt: { isNotNull: true }, workspaceId },
  });

const coverRebuild = async (workspaceId: string, builtAt: Date) => {
  const [raced] = await db
    .update(dataSources)
    .set({ demoBuiltAt: sql`greatest(${dataSources.demoBuiltAt}, ${builtAt})` })
    .where(and(eq(dataSources.workspaceId, workspaceId), isNotNull(dataSources.demoBuiltAt)))
    .returning();

  return raced ?? null;
};

const demosOffered = () =>
  getPluginRegistry().demos.map(
    ({ declaration, id }) =>
      ({
        description: declaration.description,
        icon: declaration.icon,
        id,
        title: declaration.title,
      }) satisfies DemoSummary,
  );

interface DemoOptions {
  accessMode?: AccessMode;
  /** How many connections its role may hold at once. */
  connectionLimit?: number;
}

/** Builds a demo and connects it; two calls at once for one workspace end on the one row. */
export const addDemo = async (
  workspaceId: string,
  { binding, declaration }: RegisteredDemo,
  { accessMode = DEFAULT_ACCESS_MODE, connectionLimit }: DemoOptions = {},
) => {
  const built = await buildDemo(workspaceId, declaration.id, binding.sql, connectionLimit);

  const names = await db.query.dataSources.findMany({
    columns: { nameKey: true },
    where: { workspaceId },
  });

  const taken = new Set(names.map((row) => row.nameKey));
  const { name } = freeName(`${declaration.title} demo`, taken, []);
  let row: DataSourceRow;

  try {
    row = await storingName(
      name,
      async () =>
        await insertSource(workspaceId, {
          accessMode,
          bridgeId: null,
          connection: { ...built.connection, password: built.password },
          name,
          demoBuiltAt: built.builtAt,
          schemas: [built.schema],
        }),
    );
  } catch (error) {
    const raced = violatesIndex(error, DEMO_INDEX)
      ? await coverRebuild(workspaceId, built.builtAt)
      : null;

    if (raced) {
      if (raced.schemas[0] !== built.schema) {
        await dropDemo(built.schema, built.builtAt);
      }

      return raced;
    }

    throw error;
  }

  return await browse(row);
};

/**
 * One per workspace: asking again for the same demo, or racing another call, returns the one it has;
 * asking for another is refused until it is disconnected, even when we no longer ship the one it has. Its template
 * comes with the sync that creates its objects (`prepareFirstObjects`), whichever sync that is.
 */
export const connectDemo = async (workspace: WorkspaceContext, demoId: string) => {
  const { workspaceId } = workspace;
  const existing = await demoRowOf(workspaceId);

  if (existing) {
    const held = demoOfSource(existing);

    if (held?.id !== demoId) {
      const has = held ? `the ${held.declaration.title} demo` : `a demo, "${existing.name}"`;

      throw conflict(
        `This workspace already has ${has}, and holds one at a time: disconnect it to try another.`,
      );
    }

    return { dataSource: await dto(existing, workspace) };
  }

  const demo = getPluginRegistry().demos.find(({ id }) => id === demoId);

  if (!demo) {
    throw badRequest(
      `There is no demo "${demoId}". The demos: ${demosOffered()
        .map(({ id }) => id)
        .join(", ")}.`,
    );
  }

  return { dataSource: await dto(await addDemo(workspaceId, demo), workspace) };
};

const settingsAfter = async (
  row: DataSourceRow,
  input: UpdateDataSourceInput & Pick<UpdateConnectionInput, "accessMode">,
) => {
  const { accessMode, name, schemas } = input;

  if (name !== undefined && name !== row.name) {
    await assertNameFree(row.workspaceId, name, row.id);
  }

  return { accessMode, name, nameKey: name === undefined ? undefined : nameKey(name), schemas };
};

const saveSource = async (
  workspace: WorkspaceContext,
  row: DataSourceRow,
  changes: Partial<typeof dataSources.$inferInsert>,
) => {
  const [updated] = await storingName(changes.name ?? row.name, () =>
    db
      .update(dataSources)
      .set({ ...changes, updatedAt: sql`now()` })
      .where(
        and(
          eq(dataSources.workspaceId, workspace.workspaceId),
          eq(dataSources.id, row.id),
          eq(dataSources.connectionVersion, row.connectionVersion),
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
    connectionVersion: row.connectionVersion + 1,
    secrets: await sealSecrets(credentials, workspace.workspaceId, row.id),
  });

  await saveHealth(updated, { kind: "checked", result: checked });
  evictSource(row);

  return { dataSource: await dto(await browse(updated), workspace) };
};

/** A failed drop leaves the demo's schema and role for the next build, which replaces them. */
export const releaseSource = (row: DataSourceRow) => {
  evictSource(row);
  const builtBy = row.demoBuiltAt;
  const [schema] = row.schemas;

  if (builtBy !== null && schema !== undefined) {
    scheduleBackground(async () => {
      await dropDemo(schema, builtBy);
    }, `drop the demo of workspace ${row.workspaceId}`);
  }
};

/** A database people connected is untouched; a demo is dropped. */
export const disconnectDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, ref);
  await db
    .delete(dataSources)
    .where(and(eq(dataSources.workspaceId, workspace.workspaceId), eq(dataSources.id, row.id)));
  releaseSource(row);

  return { deleted: true };
};

export const testDataSource = async (workspace: WorkspaceContext, ref: string) => {
  const row = await requireDataSourceRef(db, workspace.workspaceId, ref);

  if (!(await canOpenSecrets(row))) {
    return {
      kind: "auth",
      message: "The stored credentials can't be read anymore. Enter them again.",
      ok: false,
    } satisfies TestConnectionResult;
  }

  const handle = await openSource(row);
  const result = await handle.reader.test();

  await saveHealth(row, { kind: "checked", result });

  return result;
};

/**
 * Gives a local source's computer the password its database asks for, then tests it there and
 * records how that went. Nothing of it is stored here.
 */
export const setSourcePassword = async (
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
  const result = await handle.reader.test();
  await saveHealth(row, { kind: "checked", result });
  const after = await requireDataSourceRef(db, workspace.workspaceId, row.id);

  return { dataSource: await dto(result.ok ? await browse(after) : after, workspace) };
};

export const syncDataSourceRef = async (workspace: WorkspaceContext, ref: string) =>
  await syncRecorded(await requireDataSourceRef(db, workspace.workspaceId, ref));
