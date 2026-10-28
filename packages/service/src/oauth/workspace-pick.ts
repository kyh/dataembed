/**
 * Which workspace an OAuth grant is for: picked per authorization, never the browser's active
 * workspace (a switch in another tab must not move a grant).
 *
 * - A person with one workspace (a person with none gets their personal one first) grants for it,
 *   with no picker.
 * - A person with several picks on `/oauth/workspace`: `connectedApps.pickWorkspace` stores the
 *   pick on the session (`session.oauth_workspace_id`), leaving the active workspace and their
 *   open tabs alone, and the page continues the authorization.
 * - The provider asks `needsWorkspacePick` after login (and again when the page continues), and
 *   `grantWorkspaceId` for the consent's reference. The consent step checks the workspace its page
 *   showed against it, then clears the pick (`auth/oauth.ts`).
 */
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, session as sessionTable } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { notFound } from "../crm/errors";
import type { WorkspaceCreator } from "../crm/team";
import { ensurePersonalWorkspace } from "../crm/team";
import { strongestRole } from "../workspace/workspace-context";

/** The session's pick (`session.oauthWorkspaceId`, which better-auth's plugin types don't name). */
const pickSchema = z.string().min(1).nullish();

/** The workspace a session picked for the authorization it is in, if any. */
export const oauthWorkspacePickOf = (session: { id: string; oauthWorkspaceId?: unknown }) =>
  pickSchema.safeParse(session.oauthWorkspaceId).data ?? null;

/** The person's memberships, oldest first; a person with none gets their personal workspace. */
const membershipsOf = async (person: WorkspaceCreator) => {
  const rows = await db
    .select({ organizationId: member.organizationId, role: member.role })
    .from(member)
    .where(eq(member.userId, person.id))
    .orderBy(asc(member.createdAt), asc(member.id));
  return rows.length > 0 ? rows : [await ensurePersonalWorkspace(person)];
};

/**
 * Whether the authorization must stop at the workspace picker: the person has several
 * workspaces, and this isn't the picker's own continuation after a pick of one they still belong
 * to. A continuation alone proves nothing (any page can send one), so the pick is checked too.
 */
export const needsWorkspacePick = async (
  person: WorkspaceCreator,
  pickedWorkspaceId: string | null,
  isContinuation: boolean,
) => {
  const memberships = await membershipsOf(person);
  if (memberships.length === 1) {
    return false;
  }
  return !(
    isContinuation &&
    memberships.some((membership) => membership.organizationId === pickedWorkspaceId)
  );
};

/** The workspace a grant is for, with the person's role there. */
export interface GrantWorkspace {
  organizationId: string;
  role: MemberRole;
}

/**
 * The workspace the grant being made is for: the person's only one, else the one they picked,
 * while they still belong to it. Null when there is neither (no pick, or a pick they left).
 */
export const grantWorkspace = async (
  person: WorkspaceCreator,
  pickedWorkspaceId: string | null,
): Promise<GrantWorkspace | null> => {
  const memberships = await membershipsOf(person);
  const [only] = memberships;
  const chosen =
    memberships.length === 1
      ? only
      : memberships.find((membership) => membership.organizationId === pickedWorkspaceId);
  return chosen
    ? { organizationId: chosen.organizationId, role: strongestRole(chosen.role) }
    : null;
};

/**
 * Stores the person's pick for the authorization their session is in. NOT_FOUND for a workspace
 * they don't belong to.
 */
export const pickOAuthWorkspace = async (
  person: { sessionId: string; userId: string },
  organizationId: string,
): Promise<{ picked: true }> => {
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId: person.userId },
  });
  if (!membership) {
    throw notFound("You're not a member of that workspace.");
  }
  await db
    .update(sessionTable)
    .set({ oauthWorkspaceId: organizationId })
    .where(and(eq(sessionTable.id, person.sessionId), eq(sessionTable.userId, person.userId)));
  return { picked: true };
};

/** Forgets the session's pick once the authorization it was for is done. */
export const clearOAuthWorkspacePick = async (sessionId: string) => {
  await db
    .update(sessionTable)
    .set({ oauthWorkspaceId: null })
    .where(eq(sessionTable.id, sessionId));
};
