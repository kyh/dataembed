import { ORPCError } from "@orpc/server";
import {
  decodeFrames,
  encodeFrames,
  FRAME_CONTENT_TYPE,
  FrameError,
  MAX_BODY_BYTES,
} from "@repo/contract/bridge/bridge-frames";
import {
  BRIDGE_PROTOCOL,
  BRIDGE_PROTOCOL_HEADER,
  copyReportSchema,
  OUTDATED_BRIDGE_MESSAGE,
} from "@repo/contract/bridge/bridge-protocol";
import type { BridgeClaim, BridgeStanding } from "@repo/contract/bridge/bridge-schema";
import { BRIDGE_POLL_HOLD_MS, PAIRING_SECRET_PATTERN } from "@repo/contract/bridge/bridge-schema";
import { connectionOfStored } from "@repo/contract/data-source/postgres-connection";
import { pollWhile } from "@repo/contract/poll-while";
import { and, eq, isNotNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridgeFrames, bridges, dataSources } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { clientAddressOf } from "../auth/auth.ts";
import { RATE_LIMITS, takeBridgeRateLimit, takeClientRateLimit } from "../rate-limit.ts";
import { reportBridgedCopy } from "../table-copy/table-copies.ts";
import type { AuthenticatedBridge } from "./bridge-credential.ts";
import { authenticateBridge, claimPairing } from "./bridge-credential.ts";
import { listenFor } from "./relay-listener.ts";
import type { RelayBridge } from "./relay.ts";
import { bridgeChannel, pruneFrames, sendFrames, takeFrames } from "./relay.ts";

const ONLINE_AFTER_POLL = sql`interval '40 seconds'`;

const NOT_PAIRED =
  "This bridge isn't paired, or its pairing was revoked: run pnpm bridge to pair it again.";

const NO_STORE = { "cache-control": "no-store" };

const refused = (status: number, message: string) =>
  Response.json({ message }, { headers: NO_STORE, status });

const relayOf = ({ row }: AuthenticatedBridge) =>
  ({ id: row.id, workspaceId: row.workspaceId }) satisfies RelayBridge;

const limited = async (take: () => Promise<void>) => {
  try {
    await take();

    return null;
  } catch (error) {
    if (error instanceof ORPCError && error.code === "TOO_MANY_REQUESTS") {
      return refused(429, error.message);
    }

    throw error;
  }
};

const speaksProtocol = (headers: Headers) =>
  Number(headers.get(BRIDGE_PROTOCOL_HEADER) ?? "1") === BRIDGE_PROTOCOL;

const outdated = () => refused(426, OUTDATED_BRIDGE_MESSAGE);

const markOutdated = async ({ row }: AuthenticatedBridge) => {
  await db
    .update(bridges)
    .set({ lastSeenAt: sql`now()`, onlineUntil: null, outdatedAt: sql`now()` })
    .where(
      and(
        eq(bridges.workspaceId, row.workspaceId),
        eq(bridges.id, row.id),
        isNotNull(bridges.tokenHash),
      ),
    );
};

const admit = async (request: Request) => {
  const authenticated = await authenticateBridge(request.headers);

  if (authenticated === null) {
    return refused(401, NOT_PAIRED);
  }

  if (!speaksProtocol(request.headers)) {
    await markOutdated(authenticated);

    return outdated();
  }

  return (
    (await limited(async () => {
      await takeBridgeRateLimit(authenticated.row.id);
    })) ?? authenticated
  );
};

const claimBody = z.object({ code: z.string().max(64) });

/**
 * A computer claiming its pairing, for its credential, shown there once and never again: by the
 * secret its `pnpm bridge` keeps, asked every few seconds until a person confirms it, or by the
 * one-use code the Mac app was handed. A code is a guess at most, so its tries are few.
 */
export const serveClaim = async (request: Request) => {
  const address = clientAddressOf(request.headers) ?? "unknown";
  const body = claimBody.safeParse(await request.json().catch(() => null));
  const typed = body.success ? body.data.code : "";

  const limit = PAIRING_SECRET_PATTERN.test(typed)
    ? RATE_LIMITS.bridgeClaimWait
    : RATE_LIMITS.bridgeClaim;

  const tooMany = await limited(async () => {
    await takeClientRateLimit(limit, address);
  });

  if (tooMany !== null) {
    return tooMany;
  }

  if (!speaksProtocol(request.headers)) {
    return outdated();
  }

  const claimed = typed === "" ? null : await claimPairing(typed);

  if (claimed === null) {
    return refused(
      400,
      "This pairing isn't confirmed, or has expired: confirm it in the page pnpm bridge opened, or run pnpm bridge again.",
    );
  }

  return Response.json(
    {
      bridge: { id: claimed.row.id, name: claimed.row.name },
      token: claimed.token,
      workspace: claimed.workspace,
    } satisfies BridgeClaim,
    { headers: NO_STORE },
  );
};

const markSeen = async (relay: RelayBridge, online: boolean) => {
  await db
    .update(bridges)
    .set({
      lastSeenAt: sql`now()`,
      onlineUntil: online ? sql`now() + ${ONLINE_AFTER_POLL}` : sql`now()`,
      outdatedAt: null,
    })
    .where(
      and(
        eq(bridges.workspaceId, relay.workspaceId),
        eq(bridges.id, relay.id),
        isNotNull(bridges.tokenHash),
      ),
    );
};

/**
 * Streams the frames for the bridge as they're notified, for `BRIDGE_POLL_HOLD_MS`, then ends: the
 * bridge reads them as they come and asks again. Streaming spares each round trip of a tunnel a
 * poll of its own. Each poll counts the bridge online until a while after it ends.
 */
export const servePoll = async (request: Request) => {
  const admitted = await admit(request);

  if (admitted instanceof Response) {
    return admitted;
  }

  const relay = relayOf(admitted);
  await markSeen(relay, true);
  await pruneFrames(relay);
  const wakeup = await listenFor(bridgeChannel(relay.id));
  const deadline = Date.now() + BRIDGE_POLL_HOLD_MS;
  const cancelled = new AbortController();

  request.signal.addEventListener("abort", () => {
    cancelled.abort();
    void wakeup.close();
  });

  const body = new ReadableStream<Uint8Array>({
    cancel: async () => {
      cancelled.abort();
      await wakeup.close();
    },
    start: async (controller) => {
      try {
        const batches = pollWhile(
          () => !cancelled.signal.aborted && !request.signal.aborted && Date.now() < deadline,
          async () => await takeFrames(relay, "to_bridge"),
        );

        for await (const frames of batches) {
          if (frames.length > 0) {
            controller.enqueue(encodeFrames(frames));
          } else {
            await wakeup.next(deadline - Date.now());
          }
        }

        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        await wakeup.close();
      }
    },
  });

  return new Response(body, { headers: { ...NO_STORE, "content-type": FRAME_CONTENT_TYPE } });
};

const readCapped = async (request: Request) => {
  const declared = Number(request.headers.get("content-length") ?? "0");

  if (declared > MAX_BODY_BYTES || request.body === null) {
    return declared > MAX_BODY_BYTES ? null : new Uint8Array();
  }

  const chunks: Uint8Array[] = [];
  let size = 0;

  const body: AsyncIterable<Uint8Array> = request.body;

  for await (const chunk of body) {
    size += chunk.length;

    if (size > MAX_BODY_BYTES) {
      return null;
    }

    chunks.push(chunk);
  }

  return new Uint8Array(Buffer.concat(chunks));
};

/** What the bridge's computer read from its connections, on its way to the server's sockets. */
export const serveFrames = async (request: Request) => {
  const admitted = await admit(request);

  if (admitted instanceof Response) {
    return admitted;
  }

  const body = await readCapped(request);

  if (body === null) {
    return refused(413, `A post carries at most ${MAX_BODY_BYTES} bytes: send the rest after.`);
  }

  try {
    await sendFrames(relayOf(admitted), "to_server", decodeFrames(body));
  } catch (error) {
    if (error instanceof FrameError) {
      return refused(400, error.message);
    }

    throw error;
  }

  return new Response(null, { status: 204 });
};

/** For the bridge's `status`: what it is paired to, and the sources that reach their data through it. */
export const serveStatus = async (request: Request) => {
  const admitted = await admit(request);

  if (admitted instanceof Response) {
    return admitted;
  }

  const sources = await db
    .select({ connection: dataSources.connection, name: dataSources.name })
    .from(dataSources)
    .where(
      and(
        eq(dataSources.workspaceId, admitted.row.workspaceId),
        eq(dataSources.bridgeId, admitted.row.id),
      ),
    )
    .orderBy(dataSources.createdAt);

  return Response.json(
    {
      bridge: { id: admitted.row.id, name: admitted.row.name },
      dataSources: sources.map(({ connection, name }) => {
        const { database, host, port } = connectionOfStored(connection);

        return { database, host, name, port };
      }),
      workspace: admitted.workspace,
    } satisfies BridgeStanding,
    { headers: NO_STORE },
  );
};

/** A bridge stopping on purpose: offline at once, rather than once its last poll lapses. */
export const serveStop = async (request: Request) => {
  const admitted = await admit(request);

  if (admitted instanceof Response) {
    return admitted;
  }

  await markSeen(relayOf(admitted), false);

  return new Response(null, { status: 204 });
};

/**
 * The bridge's computer giving up its own credential. A bridge no data source uses goes; one in
 * use stays revoked, for an admin to pair again.
 */
export const serveUnpair = async (request: Request) => {
  const admitted = await admit(request);

  if (admitted instanceof Response) {
    return admitted;
  }

  const { row } = admitted;
  const ofRow = and(eq(bridges.workspaceId, row.workspaceId), eq(bridges.id, row.id));

  const [used] = await db
    .select({ id: dataSources.id })
    .from(dataSources)
    .where(and(eq(dataSources.workspaceId, row.workspaceId), eq(dataSources.bridgeId, row.id)))
    .limit(1);

  if (used === undefined) {
    await db.delete(bridges).where(ofRow);
  } else {
    await db
      .update(bridges)
      .set({ onlineUntil: null, revokedAt: sql`now()`, tokenHash: null })
      .where(ofRow);
    await db
      .delete(bridgeFrames)
      .where(and(eq(bridgeFrames.workspaceId, row.workspaceId), eq(bridgeFrames.bridgeId, row.id)));
  }

  return new Response(null, { status: 204 });
};

/**
 * A copy the bridge runs, reporting back (`reportBridgedCopy`): a cloud side's login, only to the
 * bridge running it, its rows, and how it ended.
 */
export const serveCopy = async (request: Request) => {
  const admitted = await admit(request);

  if (admitted instanceof Response) {
    return admitted;
  }

  const report = copyReportSchema.safeParse(await request.json().catch(() => null));

  if (!report.success) {
    return refused(400, "That isn't a copy's report.");
  }

  const answer = await reportBridgedCopy(admitted.row, report.data);

  switch (answer.kind) {
    case "refused": {
      return refused(answer.status, answer.message);
    }

    case "login": {
      return Response.json(answer.login, { headers: NO_STORE });
    }

    case "done": {
      return new Response(null, { status: 204 });
    }

    default: {
      const exhaustive: never = answer;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
