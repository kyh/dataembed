import { createHash, randomBytes, randomInt } from "node:crypto";

import {
  BRIDGE_TOKEN_PREFIX,
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
  PAIRING_SECRET_PATTERN,
  pairingCodeOfKey,
} from "@repo/contract/bridge/bridge-schema";
import { and, eq, gt, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridges } from "@repo/db/drizzle-schema";
import { members, workspaces } from "@repo/db/drizzle-schema-auth";

import { bearerToken } from "../api-key/api-key-auth.ts";
import type { BridgeRow } from "./bridge-status.ts";

const PAIRING_TTL_MS = 15 * 60_000;

const secretHash = (secret: string) => createHash("sha256").update(secret).digest("hex");

const pairingColumns = (hash: string, now: Date) => ({
  pairingCodeHash: hash,
  pairingExpiresAt: new Date(now.getTime() + PAIRING_TTL_MS),
  revokedAt: null,
  tokenHash: null,
});

/**
 * A pairing a computer claims: with `key`, the hash of the secret its `pnpm bridge` keeps, which
 * claims it alone; without, a one-use code the server makes, for the Mac app to claim.
 */
export const mintPairing = (key: string | undefined, now = new Date()) => {
  if (key !== undefined) {
    return { code: pairingCodeOfKey(key), columns: pairingColumns(key, now) };
  }

  const code = Array.from(
    { length: 8 },
    () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)],
  ).join("");

  return { code, columns: pairingColumns(secretHash(code), now) };
};

const claimHashOf = (typed: string) => {
  const code = normalizePairingCode(typed);

  if (code !== null) {
    return secretHash(code);
  }

  return PAIRING_SECRET_PATTERN.test(typed) ? secretHash(typed) : null;
};

const ownerColumns = { workspaceName: workspaces.name, slug: workspaces.slug };

const ownedBy = and(
  eq(members.id, bridges.createdByMemberId),
  eq(members.workspaceId, bridges.workspaceId),
);

const withOwner = () =>
  db
    .select({ bridge: bridges, ...ownerColumns })
    .from(bridges)
    .innerJoin(members, ownedBy)
    .innerJoin(workspaces, eq(workspaces.id, bridges.workspaceId));

/** A bridge's computer, as its credential names it; null for any credential that no longer acts. */
export interface AuthenticatedBridge {
  row: BridgeRow;
  workspace: { name: string; slug: string };
}

const authenticated = (found: { bridge: BridgeRow; workspaceName: string; slug: string }) =>
  ({
    row: found.bridge,
    workspace: { name: found.workspaceName, slug: found.slug },
  }) satisfies AuthenticatedBridge;

/**
 * One use: the code or secret is gone once claimed, and only while its member stands, so a pairing
 * made by someone who has since left pairs nothing.
 */
export const claimPairing = async (typed: string) => {
  const hash = claimHashOf(typed);

  if (hash === null) {
    return null;
  }

  const [found] = await withOwner().where(
    and(
      eq(bridges.pairingCodeHash, hash),
      gt(bridges.pairingExpiresAt, sql`now()`),
      isNull(bridges.revokedAt),
    ),
  );

  if (!found) {
    return null;
  }

  const token = `${BRIDGE_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;

  const [claimed] = await db
    .update(bridges)
    .set({
      pairedAt: sql`now()`,
      pairingCodeHash: null,
      pairingExpiresAt: null,
      tokenHash: secretHash(token),
    })
    .where(and(eq(bridges.id, found.bridge.id), eq(bridges.pairingCodeHash, hash)))
    .returning();

  return claimed ? { ...authenticated({ ...found, bridge: claimed }), token } : null;
};

export const authenticateBridge = async (headers: Headers) => {
  const token = bearerToken(headers);

  if (token === null || !token.startsWith(BRIDGE_TOKEN_PREFIX)) {
    return null;
  }

  const [found] = await withOwner().where(eq(bridges.tokenHash, secretHash(token)));

  return found ? authenticated(found) : null;
};
