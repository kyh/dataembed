import type { CredentialKind } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { members, users } from "@repo/db/drizzle-schema-auth";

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
  role: MemberRole | null;
  userId: string | null;
}

const LEFT: Record<CredentialKind, string> = {
  agent_session: "The person this agent session acts for is no longer a member of this workspace.",
  api_key: "This API key's creator left the workspace. Create a new key.",
  connected_app:
    "The person who connected this app is no longer a member of the workspace. A member can connect it again.",
};

export const grantorStanding = (credential: CredentialKind, row: StandingRow | undefined) => {
  if (row === undefined || row.role === null || row.userId === null || row.name === null) {
    return { kind: "left", message: LEFT[credential] } satisfies Standing;
  }

  return { kind: "member", name: row.name, role: row.role, userId: row.userId } satisfies Standing;
};
