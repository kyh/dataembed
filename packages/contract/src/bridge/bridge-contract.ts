import { z } from "zod";

import { agentWrite } from "../access.ts";
import type { InvalidationTarget } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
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
  create: workspaceProcedure({
    summary: "Pair a computer",
    description:
      "Pairs a computer as a bridge: it then serves any database it reaches (localhost, a private, VPN or Tailscale address, a tunnel's local port), each local source naming its host and port as that computer reaches them. key: the one in the link `pnpm bridge` opened on that computer, after the person checked its code matches their terminal; left out, a one-use code (15 minutes) for the Mac app. Then data_sources_connect with bridge.",
    access: agentWrite("admin", BRIDGE_READS, { irreversible: true }),
  })
    .input(createBridgeInput)
    .output(pairedBridgeSchema),

  list: workspaceProcedure({
    summary: "List bridges",
    description:
      "The workspace's bridges, one per computer: owner, status (pairing, expired, online, offline, outdated, revoked, owner_left) and the data sources each serves.",
    access: { callers: "agents", kind: "read", scope: "admin" },
  }).output(z.object({ bridges: z.array(bridgeSchema) })),

  pair: workspaceProcedure({
    summary: "Pair a computer again",
    description:
      "Pairs a bridge again (after a revoke, an expired code, a new computer): key from the link `pnpm bridge` opened there, else a one-use code for the Mac app. Its current credential stops at once; its data sources reconnect once it is paired.",
    access: agentWrite("admin", BRIDGE_READS, { destructive: true, irreversible: true }),
  })
    .input(pairBridgeInput)
    .output(pairedBridgeSchema),

  revoke: workspaceProcedure({
    summary: "Revoke a bridge",
    description:
      "Revokes a bridge's credential at once: its data sources are refused until it is paired again (bridges_pair). One no data source uses is deleted.",
    access: agentWrite("admin", BRIDGE_READS, {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(bridgeRefInput)
    .output(z.object({ bridge: bridgeSchema.nullable() })),
};
