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
          "Makes a bridge for a database only one computer reaches (localhost, StrongDM, a private or Tailscale address), host and port as it reaches them. Answers a one-use code (15 minutes) to run there: `pnpm bridge pair <code> --url <app URL>`, then `pnpm bridge run`. Then data_sources_create with bridge.",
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
          "The workspace's bridges: target (host and port on their computer), owner, status (pairing, expired, online, offline, revoked, owner_left) and the data sources through each.",
        summary: "List bridges",
      }),
      access({ callers: "agents", kind: "read", scope: "admin" }),
    )
    .output(z.object({ bridges: z.array(bridgeSchema) })),

  pair: workspaceBase
    .meta(
      openapi({
        description:
          "A new one-use pairing code for a bridge (after a revoke, an expired code, another computer). Its current credential stops at once; its data sources reconnect once it is paired.",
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
          "Revokes a bridge's credential at once: its data sources are refused until it is paired again (bridges_pair). One no data source uses is deleted.",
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
