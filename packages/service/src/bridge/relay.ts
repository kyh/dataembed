import type { Frame } from "@repo/contract/bridge/bridge-frames";
import { FRAME_KINDS } from "@repo/contract/bridge/bridge-frames";
import { and, eq, lt, sql } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { db } from "@repo/db/drizzle-client";
import { bridgeFrames } from "@repo/db/drizzle-schema";
import { z } from "zod";

export type FrameDirection = (typeof bridgeFrames.direction.enumValues)[number];

export interface RelayBridge {
  id: string;
  workspaceId: string;
}

const UNTAKEN_FRAME_TTL = sql`interval '2 minutes'`;

const FRAMES_UNDER_BODY_LIMIT = 30;

const hex = (id: string) => id.replaceAll("-", "");

export const bridgeChannel = (bridgeId: string) => `de_bridge_${hex(bridgeId)}`;

export const tunnelChannel = (tunnelId: string) => `de_tunnel_${hex(tunnelId)}`;

const takenRow = z.object({
  kind: z.enum(FRAME_KINDS),
  payload: z.instanceof(Uint8Array),
  seq: z.coerce.number(),
  tunnel_id: z.string(),
});

const notifyOf = (direction: FrameDirection, bridgeId: string) =>
  direction === "to_bridge"
    ? sql`select pg_notify(${bridgeChannel(bridgeId)}, '') from (select 1 from sent limit 1) as one`
    : sql`select pg_notify('de_tunnel_' || replace(tunnel_id::text, '-', ''), '') from (select distinct tunnel_id from sent) as tunnels`;

/**
 * One statement: the frames, and a notification to whoever waits on them once they commit. A frame
 * already there (a retried post) is skipped, so posting twice delivers once.
 */
export const sendFrames = async (
  bridge: RelayBridge,
  direction: FrameDirection,
  frames: readonly Frame[],
) => {
  if (frames.length === 0) {
    return;
  }

  const values = sql.join(
    frames.map(
      (frame) =>
        sql`(${bridge.workspaceId}, ${bridge.id}::uuid, ${frame.tunnel}::uuid, ${direction}::bridge_frame_direction, ${frame.seq}, ${frame.kind}::bridge_frame_kind, ${Buffer.from(frame.payload)})`,
    ),
    sql`, `,
  );

  await db.execute(
    sql`with sent as (insert into ${bridgeFrames} (workspace_id, bridge_id, tunnel_id, direction, seq, kind, payload) values ${values} on conflict do nothing returning tunnel_id) ${notifyOf(direction, bridge.id)}`,
  );
};

/**
 * Deletes what it returns, in one statement: a frame is read once, then gone. Concurrent takers
 * skip each other's frames; the receiving end puts a tunnel's frames back in order.
 */
export const takeFrames = async (
  bridge: RelayBridge,
  direction: FrameDirection,
  tunnelId: string | null = null,
) => {
  const ofTunnel = tunnelId === null ? sql`` : sql`and tunnel_id = ${tunnelId}::uuid`;

  const rows = await db.execute(
    sql`delete from ${bridgeFrames} where (bridge_id, tunnel_id, direction, seq) in (select bridge_id, tunnel_id, direction, seq from ${bridgeFrames} where workspace_id = ${bridge.workspaceId} and bridge_id = ${bridge.id}::uuid and direction = ${direction}::bridge_frame_direction ${ofTunnel} order by tunnel_id, seq limit ${FRAMES_UNDER_BODY_LIMIT} for update skip locked) returning tunnel_id, seq, kind, payload`,
  );

  return z
    .array(takenRow)
    .parse([...rows])
    .map(
      (row) =>
        ({
          kind: row.kind,
          payload: row.payload,
          seq: row.seq,
          tunnel: row.tunnel_id,
        }) satisfies Frame,
    )
    .toSorted((a, b) => a.tunnel.localeCompare(b.tunnel) || a.seq - b.seq);
};

/** Every frame on its way through the bridge: a credential that ends takes its tunnels with it. */
export const dropFrames = async (bridge: RelayBridge, executor: DbExecutor = db) => {
  await executor
    .delete(bridgeFrames)
    .where(
      and(eq(bridgeFrames.workspaceId, bridge.workspaceId), eq(bridgeFrames.bridgeId, bridge.id)),
    );
};

/** Frames nobody took: a tunnel whose other end went away. Per bridge, or everywhere. */
export const pruneFrames = async (bridge: RelayBridge | null = null) => {
  const old = lt(bridgeFrames.createdAt, sql`now() - ${UNTAKEN_FRAME_TTL}`);

  const deleted = await db
    .delete(bridgeFrames)
    .where(
      bridge === null
        ? old
        : and(
            eq(bridgeFrames.workspaceId, bridge.workspaceId),
            eq(bridgeFrames.bridgeId, bridge.id),
            old,
          ),
    )
    .returning({ seq: bridgeFrames.seq });

  return deleted.length;
};
