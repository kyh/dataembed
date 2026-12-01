import { z } from "zod";

import { nameKey } from "../workspace/display-name.ts";

const bridgeStatusSchema = z.discriminatedUnion("state", [
  z.object({ expiresAt: z.string(), state: z.literal("pairing") }),
  z.object({ state: z.literal("expired") }),
  z.object({ lastSeenAt: z.string(), state: z.literal("online") }),
  z.object({ lastSeenAt: z.string().nullable(), state: z.literal("offline") }),
  z.object({ lastSeenAt: z.string(), state: z.literal("outdated") }),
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
});

export type Bridge = z.infer<typeof bridgeSchema>;

/** What a data source shows of its bridge, at any scope. */
export const sourceBridgeSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: bridgeStatusSchema,
});

export type SourceBridge = z.infer<typeof sourceBridgeSchema>;

const pairingSchema = z.object({
  code: z.string(),
  expiresAt: z.string(),
});

export const pairedBridgeSchema = z.object({ bridge: bridgeSchema, pairing: pairingSchema });

const pairingKeySchema = z
  .string()
  .regex(/^[\da-f]{64}$/u, "A pairing key is 64 hex digits")
  .describe(
    "The key `pnpm bridge` put in the pairing page's link (key=…), when a computer asked to pair; left out, a one-use code is made for the Mac app to claim",
  );

export const createBridgeInput = z.object({
  key: pairingKeySchema.optional(),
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

export const pairBridgeInput = bridgeRefInput.extend({
  key: pairingKeySchema.optional(),
  replaceOnline: z
    .boolean()
    .default(false)
    .describe(
      "true pairs it again even while another computer serves it, which then stops and its sources move to the new one: only once the user confirmed that",
    ),
});

/**
 * `name`, or the first of `name (2)`, `name (3)`… no bridge of `taken` has, whatever its case: two
 * computers of one name (every "MacBook Pro") are two bridges, never one paired over the other.
 */
export const uniqueComputerName = (name: string, taken: readonly string[]) => {
  const keys = new Set(taken.map(nameKey));
  let candidate = name;

  for (let number = 2; keys.has(nameKey(candidate)); number += 1) {
    candidate = `${name} (${number})`;
  }

  return candidate;
};

export const BRIDGE_TOKEN_PREFIX = "deb_";

/** How long a poll waits for frames before it answers with none. */
export const BRIDGE_POLL_HOLD_MS = 25_000;

/** What the bridge's computer is told when it claims a code or asks how it stands. */
export const bridgeClaimSchema = z.object({
  bridge: z.object({ id: z.string(), name: z.string() }),
  token: z.string(),
  workspace: z.object({ name: z.string(), slug: z.string() }),
});

export type BridgeClaim = z.infer<typeof bridgeClaimSchema>;

export const bridgeStandingSchema = z.object({
  bridge: z.object({ id: z.string(), name: z.string() }),
  dataSources: z.array(
    z.object({ database: z.string(), host: z.string(), name: z.string(), port: z.number() }),
  ),
  workspace: z.object({ name: z.string(), slug: z.string() }),
});

export type BridgeStanding = z.infer<typeof bridgeStandingSchema>;

/** Codes are 8 of these, shown as two groups of 4: no I, L, O or U to misread. */
export const PAIRING_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const PAIRING_CODE = new RegExp(`^[${PAIRING_CODE_ALPHABET}]{8}$`, "u");

/** As typed, with or without its dash and in any case; null when it can't be a code. */
export const normalizePairingCode = (typed: string) => {
  const code = typed.trim().toUpperCase().replaceAll("-", "");

  return PAIRING_CODE.test(code) ? code : null;
};

export const formatPairingCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What a computer pairs with: the secret it keeps, and the key its pairing page names. */
export const PAIRING_SECRET_PATTERN = /^[\w-]{43}$/u;

/**
 * The code a pairing key shows, the same in the computer's terminal and on its pairing page, for
 * the person to check they match: 8 of the code alphabet, from the key's first 8 bytes.
 */
export const pairingCodeOfKey = (key: string) =>
  formatPairingCode(
    Array.from(
      { length: 8 },
      (_, index) =>
        PAIRING_CODE_ALPHABET[
          Number.parseInt(key.slice(index * 2, index * 2 + 2), 16) % PAIRING_CODE_ALPHABET.length
        ] ?? "0",
    ).join(""),
  );

/** The page a computer's `pnpm bridge` opens to be paired, in the workspace a person picks. */
export const BRIDGE_PAIR_PATH = "/bridge/pair";

/** What a person runs on a computer to pair it, then to serve its databases. */
export const BRIDGE_COMMAND = "pnpm bridge";
