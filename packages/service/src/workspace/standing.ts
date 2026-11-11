// Whether the person a credential acts for still stands, read from that credential's own join to
// them: a key through `creator_member_id`, so a rejoin doesn't revive it; a connected app or an
// agent session through the person's current membership.
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";

import { strongestRole } from "./workspace-context";

// A literal, not RequestPrincipal's kinds: importing orpc-context would close an import cycle.
export type Delegation = "agent" | "api_key" | "oauth";

/** `suspended` is a pause (`until` null: no end set); `left` is for good. */
export type Standing =
  | { kind: "member"; name: string; role: MemberRole; userId: string }
  | { kind: "suspended"; message: string; until: Date | null }
  | { kind: "left"; message: string };

/**
 * Mixed-table on purpose: drizzle nulls a nested selection only when all its columns come from one
 * left-joined table, so each field stays nullable and a missing grantor reads as `left`.
 */
export const standingColumns = {
  banExpires: user.banExpires,
  banned: user.banned,
  name: user.name,
  role: member.role,
  userId: user.id,
};

interface StandingRow {
  banExpires: Date | null;
  banned: boolean | null;
  name: string | null;
  role: string | null;
  userId: string | null;
}

const REFUSALS: Record<Delegation, { left: string; suspended: string }> = {
  agent: {
    left: "The person this agent session acts for is no longer a member of this workspace.",
    suspended: "The person this agent session acts for is suspended",
  },
  api_key: {
    left: "This API key's creator left the workspace. Create a new key.",
    suspended: "This API key's creator is suspended",
  },
  oauth: {
    left: "The person who connected this app is no longer a member of the workspace. A member can connect it again.",
    suspended: "The person who connected this app is suspended",
  },
};

export const grantorStanding = (
  delegation: Delegation,
  row: StandingRow | undefined,
  now: Date,
): Standing => {
  const refusals = REFUSALS[delegation];
  if (row === undefined || row.role === null || row.userId === null || row.name === null) {
    return { kind: "left", message: refusals.left };
  }
  const { banExpires } = row;
  if (row.banned === true && (banExpires === null || banExpires > now)) {
    const until = banExpires === null ? "" : ` until ${banExpires.toISOString()}`;
    return { kind: "suspended", message: `${refusals.suspended}${until}.`, until: banExpires };
  }
  return { kind: "member", name: row.name, role: strongestRole(row.role), userId: row.userId };
};
