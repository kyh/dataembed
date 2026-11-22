import { createHash, randomBytes, randomInt } from "node:crypto";

import {
  BRIDGE_TOKEN_PREFIX,
  normalizePairingCode,
  PAIRING_CODE_ALPHABET,
} from "@repo/contract/bridge/bridge-schema";
import { and, eq, gt, isNull, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { bridge } from "@repo/db/drizzle-schema";
import { member, organization } from "@repo/db/drizzle-schema-auth";

import { bearerToken } from "../api-keys/api-key-auth";
import type { BridgeRow } from "./bridge-status";

const PAIRING_TTL_MS = 15 * 60_000;

/** Its seed is never stored: only this hash, as an API key's. */
export const secretHash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export const mintPairing = (now = new Date()) => {
  const code = Array.from(
    { length: 8 },
    () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)],
  ).join("");

  return {
    code,
    columns: {
      pairingCodeHash: secretHash(code),
      pairingExpiresAt: new Date(now.getTime() + PAIRING_TTL_MS),
      revokedAt: null,
      tokenHash: null,
    },
  };
};

const ownerColumns = { organizationName: organization.name, slug: organization.slug };

const ownedBy = and(
  eq(member.id, bridge.ownerMemberId),
  eq(member.organizationId, bridge.organizationId),
);

const withOwner = () =>
  db
    .select({ bridge, ...ownerColumns })
    .from(bridge)
    .innerJoin(member, ownedBy)
    .innerJoin(organization, eq(organization.id, bridge.organizationId));

/** A bridge's computer, as its credential names it; null for any credential that no longer acts. */
export interface AuthenticatedBridge {
  row: BridgeRow;
  workspace: { name: string; slug: string };
}

const authenticated = (found: { bridge: BridgeRow; organizationName: string; slug: string }) =>
  ({
    row: found.bridge,
    workspace: { name: found.organizationName, slug: found.slug },
  }) satisfies AuthenticatedBridge;

/**
 * One use: the code is gone once claimed, and only while its member stands, so a code made by
 * someone who has since left pairs nothing.
 */
export const claimPairing = async (typed: string) => {
  const code = normalizePairingCode(typed);

  if (code === null) {
    return null;
  }

  const [found] = await withOwner().where(
    and(
      eq(bridge.pairingCodeHash, secretHash(code)),
      gt(bridge.pairingExpiresAt, sql`now()`),
      isNull(bridge.revokedAt),
    ),
  );

  if (!found) {
    return null;
  }

  const token = `${BRIDGE_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;

  const [claimed] = await db
    .update(bridge)
    .set({
      pairedAt: sql`now()`,
      pairingCodeHash: null,
      pairingExpiresAt: null,
      tokenHash: secretHash(token),
    })
    .where(and(eq(bridge.id, found.bridge.id), eq(bridge.pairingCodeHash, secretHash(code))))
    .returning();

  return claimed ? { ...authenticated({ ...found, bridge: claimed }), token } : null;
};

export const authenticateBridge = async (headers: Headers) => {
  const token = bearerToken(headers);

  if (token === null || !token.startsWith(BRIDGE_TOKEN_PREFIX)) {
    return null;
  }

  const [found] = await withOwner().where(eq(bridge.tokenHash, secretHash(token)));

  return found ? authenticated(found) : null;
};
