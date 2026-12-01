import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { InvalidationTarget } from "../access.ts";
import { access } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  bridgeRefInput,
  bridgeSchema,
  createBridgeInput,
  pairBridgeInput,
  pairedBridgeSchema,
} from "./bridge-schema.ts";

const BRIDGE_READS = ["bridges", "dataSources"] as const satisfies readonly InvalidationTarget[];

/**
 * A bridge is a computer that serves the databases only it reaches: it runs the statements the
 * server compiles for each local source on it, signed in with the passwords kept there.
 */
export const bridgeContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Pairs a computer as a bridge: it then serves any database it reaches (localhost, a private, VPN or Tailscale address, a tunnel's local port), each local source naming its host and port as that computer reaches them. key: the one in the link `pnpm bridge` opened on that computer, after the person checked its code matches their terminal; left out, a one-use code (15 minutes) for the Mac app. Then data_sources_connect with bridge.",
        summary: "Pair a computer",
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
          "The workspace's bridges, one per computer: owner, status (pairing, expired, online, offline, outdated, revoked, owner_left) and the data sources each serves.",
        summary: "List bridges",
      }),
      access({ callers: "agents", kind: "read", scope: "admin" }),
    )
    .output(z.object({ bridges: z.array(bridgeSchema) })),

  pair: workspaceBase
    .meta(
      openapi({
        description:
          "Pairs a bridge again (after a revoke, an expired code, a new computer): key from the link `pnpm bridge` opened there, else a one-use code for the Mac app. Its current credential stops at once; its data sources reconnect once it is paired.",
        summary: "Pair a computer again",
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
    .input(pairBridgeInput)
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
