import { ORPCError } from "@orpc/server";
import type { Bridge, CreateBridgeInput } from "@repo/contract/bridge/bridge-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import type { RefusalData } from "@repo/contract/error-data";
import { nameKey } from "@repo/contract/workspace/display-name";
import { and, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridgeFrames, bridges, dataSources, objects } from "@repo/db/drizzle-schema";
import { members, users } from "@repo/db/drizzle-schema-auth";

import { conflict, forbidden, nameTaken, notFound, uniqueViolationOf } from "../errors.ts";
import { membershipIdOf } from "../workspace/membership.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { mintPairing } from "./bridge-credential.ts";
import type { BridgeRoute } from "./bridge-session.ts";
import type { BridgeRow } from "./bridge-status.ts";
import { bridgeRefusalOf, bridgeStatusOf } from "./bridge-status.ts";

const NAME_INDEX = "bridge_org_name_key_idx";
const PAIRING_INDEX = "bridge_pairing_code_hash_idx";

const pairedAlready = () =>
  conflict(
    "This computer's pairing is confirmed already: run pnpm bridge there again to pair anew.",
  );

interface ReadBridge {
  ownerName: string | null;
  row: BridgeRow;
}

const readBridges = async (workspaceId: string, only?: string) => {
  const rows = await db
    .select({ ownerName: users.name, row: bridges })
    .from(bridges)
    .leftJoin(
      members,
      and(eq(members.id, bridges.createdByMemberId), eq(members.workspaceId, bridges.workspaceId)),
    )
    .leftJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(bridges.workspaceId, workspaceId),
        only === undefined ? undefined : eq(bridges.id, only),
      ),
    )
    .orderBy(bridges.createdAt);

  return rows satisfies ReadBridge[];
};

const statusOf = (read: ReadBridge, now = new Date()) =>
  bridgeStatusOf(read.row, read.ownerName !== null, now);

const sourcesUsing = async (workspaceId: string, bridgeIds: readonly string[]) => {
  if (bridgeIds.length === 0) {
    return new Map<string, { id: string; name: string }[]>();
  }

  const rows = await db
    .select({ bridgeId: dataSources.bridgeId, id: dataSources.id, name: dataSources.name })
    .from(dataSources)
    .where(
      and(eq(dataSources.workspaceId, workspaceId), inArray(dataSources.bridgeId, [...bridgeIds])),
    )
    .orderBy(dataSources.createdAt);

  const using = new Map<string, { id: string; name: string }[]>();

  for (const { bridgeId, id, name } of rows) {
    if (bridgeId !== null) {
      using.set(bridgeId, [...(using.get(bridgeId) ?? []), { id, name }]);
    }
  }

  return using;
};

const toBridge = (read: ReadBridge, sources: { id: string; name: string }[]) =>
  ({
    createdAt: read.row.createdAt.toISOString(),
    dataSources: sources,
    id: read.row.id,
    name: read.row.name,
    owner: read.ownerName === null ? null : { name: read.ownerName },
    status: statusOf(read),
  }) satisfies Bridge;

const dtosOf = async (workspaceId: string, reads: readonly ReadBridge[]) => {
  const using = await sourcesUsing(
    workspaceId,
    reads.map(({ row }) => row.id),
  );

  return reads.map((read) => toBridge(read, using.get(read.row.id) ?? []));
};

const dtoOf = async (workspaceId: string, id: string) => {
  const [read] = await readBridges(workspaceId, id);

  if (!read) {
    throw notFound("This bridge no longer exists.");
  }

  const [dto] = await dtosOf(workspaceId, [read]);

  return dto ?? toBridge(read, []);
};

export const listBridges = async (workspace: WorkspaceContext) => ({
  bridges: await dtosOf(workspace.workspaceId, await readBridges(workspace.workspaceId)),
});

/** By id, else by name, as `bridges_list` shows them: names don't repeat in a workspace. */
export const requireBridgeRef = async (workspaceId: string, ref: string) => {
  const named = ref.trim();
  const reads = await readBridges(workspaceId);

  const found =
    reads.find(({ row }) => row.id === named) ??
    reads.find(({ row }) => row.nameKey === nameKey(named));

  if (found === undefined) {
    throw notFound(`No bridge "${named}" in this workspace.`);
  }

  return found;
};

const bridgeNameTaken = (name: string) =>
  nameTaken(
    `A bridge named "${name}" already exists (bridge names can't repeat, whatever their case). Pick another name.`,
  );

export const createBridge = async (workspace: WorkspaceContext, input: CreateBridgeInput) => {
  const createdByMemberId = await membershipIdOf(workspace.workspaceId, workspace.userId);

  if (createdByMemberId === null) {
    throw forbidden("Only members of this workspace can make its bridges.");
  }

  const pairing = mintPairing(input.key);
  let inserted: BridgeRow | undefined;

  try {
    [inserted] = await db
      .insert(bridges)
      .values({
        ...pairing.columns,
        name: input.name,
        nameKey: nameKey(input.name),
        workspaceId: workspace.workspaceId,
        createdByMemberId,
      })
      .returning();
  } catch (error) {
    const violated = uniqueViolationOf(error)?.constraint_name;

    if (violated === NAME_INDEX) {
      throw bridgeNameTaken(input.name);
    }

    throw violated === PAIRING_INDEX ? pairedAlready() : error;
  }

  if (!inserted) {
    throw new Error("Inserting the bridge returned no row.");
  }

  return {
    bridge: await dtoOf(workspace.workspaceId, inserted.id),
    pairing: { code: pairing.code, expiresAt: pairing.columns.pairingExpiresAt.toISOString() },
  };
};

const dropFrames = (row: BridgeRow) =>
  db
    .delete(bridgeFrames)
    .where(and(eq(bridgeFrames.workspaceId, row.workspaceId), eq(bridgeFrames.bridgeId, row.id)));

const servedElsewhere = async ({ row }: ReadBridge) => {
  const using = await sourcesUsing(row.workspaceId, [row.id]);
  const sources = using.get(row.id) ?? [];

  const serving =
    sources.length === 0 ? "no data source yet" : sources.map(({ name }) => name).join(", ");

  return new ORPCError("CONFLICT", {
    data: { reason: "bridge-online" } satisfies RefusalData,
    message: `${row.name} is online now, serving ${serving}: pairing it again stops that computer and moves them to the new one. Confirm to replace it, or pair this computer under another name.`,
  });
};

/**
 * Whoever asks owns it from now: the new pairing is theirs. One a computer serves now is paired
 * again only on `replaceOnline`, the person's confirmation.
 */
export const pairBridge = async (
  workspace: WorkspaceContext,
  input: { bridge: string; key?: string | undefined; replaceOnline?: boolean | undefined },
) => {
  const read = await requireBridgeRef(workspace.workspaceId, input.bridge);
  const { row } = read;

  if (statusOf(read).state === "online" && input.replaceOnline !== true) {
    throw await servedElsewhere(read);
  }

  const createdByMemberId = await membershipIdOf(workspace.workspaceId, workspace.userId);

  if (createdByMemberId === null) {
    throw forbidden("Only members of this workspace can pair its bridges.");
  }

  const pairing = mintPairing(input.key);

  try {
    await db
      .update(bridges)
      .set({ ...pairing.columns, onlineUntil: null, createdByMemberId })
      .where(and(eq(bridges.workspaceId, row.workspaceId), eq(bridges.id, row.id)));
  } catch (error) {
    throw uniqueViolationOf(error)?.constraint_name === PAIRING_INDEX ? pairedAlready() : error;
  }

  await dropFrames(row);

  return {
    bridge: await dtoOf(workspace.workspaceId, row.id),
    pairing: { code: pairing.code, expiresAt: pairing.columns.pairingExpiresAt.toISOString() },
  };
};

/** A bridge no data source uses goes; one in use stays, revoked, so its sources keep their link. */
export const revokeBridge = async (workspace: WorkspaceContext, ref: string) => {
  const { row } = await requireBridgeRef(workspace.workspaceId, ref);
  const ofRow = and(eq(bridges.workspaceId, row.workspaceId), eq(bridges.id, row.id));
  const using = await sourcesUsing(row.workspaceId, [row.id]);

  if ((using.get(row.id) ?? []).length === 0) {
    await db.delete(bridges).where(ofRow);

    return { bridge: null };
  }

  await db
    .update(bridges)
    .set({
      onlineUntil: null,
      pairingCodeHash: null,
      pairingExpiresAt: null,
      revokedAt: sql`coalesce(${bridges.revokedAt}, now())`,
      tokenHash: null,
    })
    .where(ofRow);
  await dropFrames(row);

  return { bridge: await dtoOf(workspace.workspaceId, row.id) };
};

/** Every bridge the workspace's sources use, as a source shows it. */
export const sourceBridgesOf = async (workspaceId: string) => {
  const reads = await readBridges(workspaceId);
  const now = new Date();

  return new Map(
    reads.map((read) => [
      read.row.id,
      { id: read.row.id, name: read.row.name, status: statusOf(read, now) },
    ]),
  );
};

/** The bridge a source or a test names: in this workspace, by id or name. */
export const bridgeFor = async (workspaceId: string, ref: string) => {
  const { row } = await requireBridgeRef(workspaceId, ref);

  return row;
};

/** A local source as its route names it: its database's host and port on its computer. */
export interface RoutedSource {
  host: string;
  /** Null for details not saved yet. */
  id: string | null;
  name: string;
  port: number;
}

/**
 * How `source` reaches its database through the bridge `row`, on the computer it names, refusing
 * whenever that computer isn't online.
 */
export const bridgeRoute = (
  row: Pick<BridgeRow, "id" | "name" | "workspaceId">,
  source: RoutedSource,
) =>
  ({
    bridge: { id: row.id, workspaceId: row.workspaceId },
    computer: row.name,
    refusal: async () => {
      const [read] = await readBridges(row.workspaceId, row.id);

      return read
        ? bridgeRefusalOf({ computer: row.name, source: source.name }, statusOf(read))
        : `${source.name} is on ${row.name}, whose bridge no longer exists: connect through another.`;
    },
    source: source.name,
    sourceId: source.id,
    target: { host: source.host, port: source.port },
  }) satisfies BridgeRoute;

/**
 * Why an object's records can't be reached now: its data source is local and its computer is
 * away. Null for a cloud source, or one whose computer is online.
 */
export const objectSourceRefusal = async (workspaceId: string, objectId: string) => {
  const [row] = await db
    .select({
      bridgeId: dataSources.bridgeId,
      connection: dataSources.connection,
      id: dataSources.id,
      name: dataSources.name,
    })
    .from(objects)
    .innerJoin(
      dataSources,
      and(
        eq(dataSources.workspaceId, objects.workspaceId),
        eq(dataSources.id, objects.dataSourceId),
      ),
    )
    .where(and(eq(objects.workspaceId, workspaceId), eq(objects.id, objectId)));

  if (row?.bridgeId === null || row === undefined) {
    return null;
  }

  const { host, port } = connectionOfStored(row.connection);

  return await bridgeRoute(await bridgeFor(workspaceId, row.bridgeId), {
    host,
    id: row.id,
    name: row.name,
    port,
  }).refusal();
};
