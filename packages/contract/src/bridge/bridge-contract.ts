import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { ReadTarget } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import {
  bridgeRefInput,
  bridgeSchema,
  createBridgeInput,
  pairedBridgeSchema,
} from "./bridge-schema";

const BRIDGE_READS = ["bridges", "dataSources"] as const satisfies readonly ReadTarget[];

/**
 * A bridge lets the server reach a database only the person's computer reaches: it relays the
 * Postgres connection, byte for byte, from that computer.
 */
export const bridgeContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Makes a bridge for a database only one computer reaches (localhost, a StrongDM listener, a private or Tailscale address): host and port as that computer reaches them, fixed for good. Answers a one-use pairing code, valid 15 minutes: on that computer, run `pnpm bridge pair <code> --url <this app's URL>`, then `pnpm bridge run`, or pair the Mac app. Then connect a data source through it (data_sources_create with bridge). The code can't be read again.",
        summary: "Make a bridge",
      }),
      access({
        callers: "agents",
        invalidates: BRIDGE_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(createBridgeInput)
    .output(pairedBridgeSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's bridges: name, target (host and port as their computer reaches them), owner (null once they left), status (pairing, expired, online, offline with when last seen, revoked, owner_left) and the data sources connected through each.",
        summary: "List bridges",
      }),
      access({ callers: "agents", kind: "read", scope: "admin" }),
    )
    .output(z.object({ bridges: z.array(bridgeSchema) })),

  pair: workspaceBase
    .meta(
      openapi({
        description:
          "A new one-use pairing code for a bridge, to pair it again (after a revoke, an expired code or on another computer). Its current credential stops working at once; its data sources stay and reconnect once it is paired.",
        summary: "Pair a bridge again",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: BRIDGE_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(bridgeRefInput)
    .output(pairedBridgeSchema),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes a bridge's credential at once: its computer can no longer relay, and its data sources' reads and writes are refused until it is paired again (bridges_pair). A bridge no data source uses is deleted.",
        summary: "Revoke a bridge",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: BRIDGE_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(bridgeRefInput)
    .output(z.object({ bridge: bridgeSchema.nullable() })),
};
