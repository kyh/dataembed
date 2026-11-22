import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { members, users } from "@repo/db/drizzle-schema-auth";

import { strongestRole } from "./workspace-context";

export type Delegation = "agent" | "api_key" | "oauth";

export type Standing =
  | { kind: "member"; name: string; role: MemberRole; userId: string }
  | { kind: "left"; message: string };

/**
 * Mixed-table on purpose: drizzle nulls a nested selection only when all its columns come from one
 * left-joined table, so each field stays nullable and a missing grantor reads as `left`.
 */
export const standingColumns = {
  name: users.name,
  role: members.role,
  userId: users.id,
};

interface StandingRow {
  name: string | null;
  role: string | null;
  userId: string | null;
}

const LEFT: Record<Delegation, string> = {
  agent: "The person this agent session acts for is no longer a member of this workspace.",
  api_key: "This API key's creator left the workspace. Create a new key.",
  oauth:
    "The person who connected this app is no longer a member of the workspace. A member can connect it again.",
};

export const grantorStanding = (delegation: Delegation, row: StandingRow | undefined) => {
  if (row === undefined || row.role === null || row.userId === null || row.name === null) {
    return { kind: "left", message: LEFT[delegation] } satisfies Standing;
  }

  return {
    kind: "member",
    name: row.name,
    role: strongestRole(row.role),
    userId: row.userId,
  } satisfies Standing;
};
