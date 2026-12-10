import { loginKeySchema } from "@repo/contract/bridge/bridge-protocol";
import { z } from "zod";

/** Every message between the Mac app and its relay process, by name: requests both ways, and two notifications. */
export const RELAY_METHODS = {
  keep: "passwords.keep",
  lookup: "passwords.lookup",
  ready: "relay.ready",
  relay: "relay.run",
  status: "relay.status",
  stop: "relay.stop",
} as const;

export type RelayMethod = (typeof RELAY_METHODS)[keyof typeof RELAY_METHODS];

export const relayStatusSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("running"), tunnels: z.number().int().min(0) }),
  z.object({ kind: z.literal("reconnecting"), message: z.string() }),
]);

export const keepSchema = z.object({ login: loginKeySchema, password: z.string().min(1) });

export const lookupSchema = z.object({ login: loginKeySchema });

export const passwordSchema = z.string().nullable();

export const nothingSchema = z.null();

/** A message as either end posts it: one JSON-RPC line. */
export const lineSchema = z.string();
