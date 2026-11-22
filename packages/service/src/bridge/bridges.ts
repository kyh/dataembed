import type { Bridge, CreateBridgeInput } from "@repo/contract/bridge/bridge-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import type { RefusalData } from "@repo/contract/error-data";
import { nameKey } from "@repo/contract/workspace/display-name";
import { ORPCError } from "@orpc/server";
import { and, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridge, bridgeFrame, crmObject, dataSource } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";

import { conflict, forbidden, nameTaken, notFound, uniqueViolationOf } from "../crm/errors";
import { membershipIdOf } from "../workspace/membership";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { BridgeRoute } from "./bridge-session";
import type { BridgeRow } from "./bridge-status";
import { bridgeRefusalOf, bridgeStatusOf } from "./bridge-status";
import { mintPairing } from "./bridge-credential";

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

const readBridges = async (organizationId: string, only?: string) => {
  const rows = await db
    .select({ ownerName: user.name, row: bridge })
    .from(bridge)
    .leftJoin(
      member,
      and(eq(member.id, bridge.ownerMemberId), eq(member.organizationId, bridge.organizationId)),
    )
    .leftJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(bridge.organizationId, organizationId),
        only === undefined ? undefined : eq(bridge.id, only),
      ),
    )
    .orderBy(bridge.createdAt);

  return rows satisfies ReadBridge[];
};

const statusOf = (read: ReadBridge, now = new Date()) =>
  bridgeStatusOf(read.row, read.ownerName !== null, now);

const sourcesUsing = async (organizationId: string, bridgeIds: readonly string[]) => {
  if (bridgeIds.length === 0) {
    return new Map<string, { id: string; name: string }[]>();
  }

  const rows = await db
    .select({ bridgeId: dataSource.bridgeId, id: dataSource.id, name: dataSource.name })
    .from(dataSource)
    .where(
      and(
        eq(dataSource.organizationId, organizationId),
        inArray(dataSource.bridgeId, [...bridgeIds]),
      ),
    )
    .orderBy(dataSource.createdAt);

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

const dtosOf = async (organizationId: string, reads: readonly ReadBridge[]) => {
  const using = await sourcesUsing(
    organizationId,
    reads.map(({ row }) => row.id),
  );

  return reads.map((read) => toBridge(read, using.get(read.row.id) ?? []));
};

const dtoOf = async (organizationId: string, id: string) => {
  const [read] = await readBridges(organizationId, id);

  if (!read) {
    throw notFound("This bridge no longer exists.");
  }

  const [dto] = await dtosOf(organizationId, [read]);

  return dto ?? toBridge(read, []);
};

export const listBridges = async (workspace: WorkspaceContext) => ({
  bridges: await dtosOf(workspace.organizationId, await readBridges(workspace.organizationId)),
});

/** By id, else by name, as `bridges_list` shows them: names don't repeat in a workspace. */
export const requireBridgeRef = async (organizationId: string, ref: string) => {
  const named = ref.trim();
  const reads = await readBridges(organizationId);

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
  const ownerMemberId = await membershipIdOf(workspace.organizationId, workspace.userId);

  if (ownerMemberId === null) {
    throw forbidden("Only members of this workspace can make its bridges.");
  }

  const pairing = mintPairing(input.key);
  let inserted: BridgeRow | undefined;

  try {
    [inserted] = await db
      .insert(bridge)
      .values({
        ...pairing.columns,
        name: input.name,
        nameKey: nameKey(input.name),
        organizationId: workspace.organizationId,
        ownerMemberId,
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
    bridge: await dtoOf(workspace.organizationId, inserted.id),
    pairing: { code: pairing.code, expiresAt: pairing.columns.pairingExpiresAt.toISOString() },
  };
};

const dropFrames = (row: BridgeRow) =>
  db
    .delete(bridgeFrame)
    .where(
      and(eq(bridgeFrame.organizationId, row.organizationId), eq(bridgeFrame.bridgeId, row.id)),
    );

const servedElsewhere = async ({ row }: ReadBridge) => {
  const using = await sourcesUsing(row.organizationId, [row.id]);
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
  const read = await requireBridgeRef(workspace.organizationId, input.bridge);
  const { row } = read;

  if (statusOf(read).state === "online" && input.replaceOnline !== true) {
    throw await servedElsewhere(read);
  }

  const ownerMemberId = await membershipIdOf(workspace.organizationId, workspace.userId);

  if (ownerMemberId === null) {
    throw forbidden("Only members of this workspace can pair its bridges.");
  }

  const pairing = mintPairing(input.key);

  try {
    await db
      .update(bridge)
      .set({ ...pairing.columns, onlineUntil: null, ownerMemberId })
      .where(and(eq(bridge.organizationId, row.organizationId), eq(bridge.id, row.id)));
  } catch (error) {
    throw uniqueViolationOf(error)?.constraint_name === PAIRING_INDEX ? pairedAlready() : error;
  }

  await dropFrames(row);

  return {
    bridge: await dtoOf(workspace.organizationId, row.id),
    pairing: { code: pairing.code, expiresAt: pairing.columns.pairingExpiresAt.toISOString() },
  };
};

/** A bridge no data source uses goes; one in use stays, revoked, so its sources keep their link. */
export const revokeBridge = async (workspace: WorkspaceContext, ref: string) => {
  const { row } = await requireBridgeRef(workspace.organizationId, ref);
  const ofRow = and(eq(bridge.organizationId, row.organizationId), eq(bridge.id, row.id));
  const using = await sourcesUsing(row.organizationId, [row.id]);

  if ((using.get(row.id) ?? []).length === 0) {
    await db.delete(bridge).where(ofRow);

    return { bridge: null };
  }

  await db
    .update(bridge)
    .set({
      onlineUntil: null,
      pairingCodeHash: null,
      pairingExpiresAt: null,
      revokedAt: sql`coalesce(${bridge.revokedAt}, now())`,
      tokenHash: null,
    })
    .where(ofRow);
  await dropFrames(row);

  return { bridge: await dtoOf(workspace.organizationId, row.id) };
};

/** Every bridge the workspace's sources use, as a source shows it. */
export const sourceBridgesOf = async (organizationId: string) => {
  const reads = await readBridges(organizationId);
  const now = new Date();

  return new Map(
    reads.map((read) => [
      read.row.id,
      { id: read.row.id, name: read.row.name, status: statusOf(read, now) },
    ]),
  );
};

/** The bridge a source or a test names: in this workspace, by id or name. */
export const bridgeFor = async (organizationId: string, ref: string) => {
  const { row } = await requireBridgeRef(organizationId, ref);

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
  row: Pick<BridgeRow, "id" | "name" | "organizationId">,
  source: RoutedSource,
) =>
  ({
    bridge: { id: row.id, organizationId: row.organizationId },
    computer: row.name,
    refusal: async () => {
      const [read] = await readBridges(row.organizationId, row.id);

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
export const objectSourceRefusal = async (organizationId: string, objectId: string) => {
  const [row] = await db
    .select({
      bridgeId: dataSource.bridgeId,
      connection: dataSource.connection,
      id: dataSource.id,
      name: dataSource.name,
    })
    .from(crmObject)
    .innerJoin(
      dataSource,
      and(
        eq(dataSource.organizationId, crmObject.organizationId),
        eq(dataSource.id, crmObject.dataSourceId),
      ),
    )
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.id, objectId)));

  if (row?.bridgeId === null || row === undefined) {
    return null;
  }

  const { host, port } = connectionOfStored(row.connection);

  return await bridgeRoute(await bridgeFor(organizationId, row.bridgeId), {
    host,
    id: row.id,
    name: row.name,
    port,
  }).refusal();
};
