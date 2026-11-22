import { z } from "zod";

/**
 * Where a bridge connects, as its own computer reaches it: localhost, a StrongDM listener, a
 * private or Tailscale address. Fixed when it is made: the bridge connects there and nowhere else.
 */
export const bridgeTargetSchema = z.object({
  host: z
    .string()
    .trim()
    .min(1, "Host is required")
    .max(253)
    .refine((host) => !/[/,@?#\s]/u.test(host), "Host must be a bare host name or IP address")
    .refine((host) => host.split(":").length !== 2, "Put the port in the port field, not the host")
    .describe("The database's host as the bridge's computer reaches it (localhost for sdm)"),
  port: z.number().int().min(1).max(65_535).describe("The database's port on that computer"),
});

export type BridgeTarget = z.infer<typeof bridgeTargetSchema>;

/** A bridge's credential and pairing, as one state. */
export const bridgeStatusSchema = z.discriminatedUnion("state", [
  z.object({ expiresAt: z.string(), state: z.literal("pairing") }),
  z.object({ state: z.literal("expired") }),
  z.object({ lastSeenAt: z.string(), state: z.literal("online") }),
  z.object({ lastSeenAt: z.string().nullable(), state: z.literal("offline") }),
  z.object({ at: z.string(), state: z.literal("revoked") }),
  z.object({ state: z.literal("owner_left") }),
]);

export type BridgeStatus = z.infer<typeof bridgeStatusSchema>;

export const bridgeSchema = z.object({
  createdAt: z.string(),
  dataSources: z.array(z.object({ id: z.string(), name: z.string() })),
  id: z.string(),
  name: z.string(),
  /** The member it acts for, null once they left the workspace. */
  owner: z.object({ name: z.string() }).nullable(),
  status: bridgeStatusSchema,
  target: bridgeTargetSchema,
});

export type Bridge = z.infer<typeof bridgeSchema>;

/** What a data source shows of its bridge, at any scope: never its target. */
export const sourceBridgeSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: bridgeStatusSchema,
});

export type SourceBridge = z.infer<typeof sourceBridgeSchema>;

export const pairingSchema = z.object({
  /** One use, until `expiresAt`: `pnpm bridge pair <code> --url <app>` on the bridge's computer. */
  code: z.string(),
  expiresAt: z.string(),
});

export const pairedBridgeSchema = z.object({ bridge: bridgeSchema, pairing: pairingSchema });

export const createBridgeInput = bridgeTargetSchema.extend({
  name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(80)
    .describe("Names the computer it runs on: “Kim's MacBook”"),
});

export type CreateBridgeInput = z.infer<typeof createBridgeInput>;

export const bridgeRefInput = z.object({
  bridge: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The bridge's id or name, as bridges_list shows it"),
});

export const BRIDGE_TOKEN_PREFIX = "deb_";

/** How long a poll waits for frames before it answers with none. */
export const BRIDGE_POLL_HOLD_MS = 25_000;

/** What the bridge's computer is told when it claims a code or asks how it stands. */
export const bridgeClaimSchema = z.object({
  bridge: z.object({ id: z.string(), name: z.string(), target: bridgeTargetSchema }),
  token: z.string(),
  workspace: z.object({ name: z.string(), slug: z.string() }),
});

export type BridgeClaim = z.infer<typeof bridgeClaimSchema>;

export const bridgeStandingSchema = z.object({
  bridge: z.object({ id: z.string(), name: z.string(), target: bridgeTargetSchema }),
  dataSources: z.array(z.object({ name: z.string() })),
  workspace: z.object({ name: z.string(), slug: z.string() }),
});

export type BridgeStanding = z.infer<typeof bridgeStandingSchema>;

/** Codes are 8 of these, shown as two groups of 4: no I, L, O or U to misread. */
export const PAIRING_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** As typed, with or without its dash and in any case; null when it can't be a code. */
export const normalizePairingCode = (typed: string) => {
  const code = typed.trim().toUpperCase().replaceAll("-", "");

  return code.length === 8 && [...code].every((char) => PAIRING_CODE_ALPHABET.includes(char))
    ? code
    : null;
};

export const formatPairingCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What a person runs on the bridge's computer, from a checkout of dataembed. */
export const pairCommand = (code: string, appUrl: string) =>
  `pnpm bridge pair ${formatPairingCode(code)} --url ${appUrl}`;
