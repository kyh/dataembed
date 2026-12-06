import { roleReaches } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { and, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor, DbTransaction } from "@repo/db/drizzle-client";
import { members, users, workspaces } from "@repo/db/drizzle-schema-auth";

import { forbidden, notFound } from "../errors.ts";
import { ADMINS_ONLY } from "./procedure-access.ts";
import type { WorkspaceContext } from "./workspace-context.ts";

export interface SignedInPerson {
  email: string;
  id: string;
  name: string;
}

export interface FoundMember {
  email: string;
  memberId: string;
  role: MemberRole;
  userId: string;
}

/** Which of `userIds` are members of the workspace now; a null id is no one's. */
export const membersAmong = async (
  executor: DbExecutor,
  workspaceId: string,
  userIds: readonly (string | null)[],
) => {
  const ids = [...new Set(userIds.flatMap((id) => (id === null ? [] : [id])))];

  const rows =
    ids.length === 0
      ? []
      : await executor
          .select({ userId: members.userId })
          .from(members)
          .where(and(eq(members.workspaceId, workspaceId), inArray(members.userId, ids)));

  return new Set(rows.map((row) => row.userId));
};

export const membershipIdOf = async (workspaceId: string, userId: string) => {
  const membership = await db.query.members.findFirst({
    columns: { id: true },
    where: { userId, workspaceId },
  });

  return membership?.id ?? null;
};

/** Every write to a workspace's roster or invitations takes this lock first. */
export const lockWorkspace = async (
  tx: DbTransaction,
  workspaceId: string,
  strength: "no key update" | "update" = "no key update",
) => {
  const [locked] = await tx
    .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for(strength);

  if (!locked) {
    throw notFound("This workspace no longer exists.");
  }

  return locked;
};

const byEmail = (email: string) => eq(sql`lower(${users.email})`, email.toLowerCase());

export const findMember = async (
  tx: DbTransaction,
  workspaceId: string,
  by: { email: string } | { userId: string },
) => {
  const [row] = await tx
    .select({
      email: users.email,
      memberId: members.id,
      role: members.role,
      userId: members.userId,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.workspaceId, workspaceId),
        "email" in by ? byEmail(by.email) : eq(members.userId, by.userId),
      ),
    )
    .limit(1);

  return row ?? null;
};

export const actingMember = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  const acting = await findMember(tx, workspace.workspaceId, { userId: workspace.userId });

  if (!acting) {
    throw forbidden("You're no longer a member of this workspace.");
  }

  return acting;
};

export const managingMember = async (tx: DbTransaction, workspace: WorkspaceContext) => {
  const acting = await actingMember(tx, workspace);

  if (!roleReaches(acting.role, "admin")) {
    throw forbidden(ADMINS_ONLY);
  }

  return acting;
};
