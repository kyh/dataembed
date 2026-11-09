// The pick rides in the authorization request (`workspace`, a slug), never the session: the
// provider passes unknown parameters through and signs them into the consent page's query. A signed
// query can't take a parameter more and `/oauth2/continue` takes none, so a pick restarts the
// authorization as a new request, which the provider checks again from the start.
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization } from "@repo/db/drizzle-schema-auth";

import { strongestRole } from "../workspace/workspace-context";

export const WORKSPACE_PARAM = "workspace";

const SIGNING_PARAMS = new Set(["sig", "exp", "ba_iat", "ba_pl", "ba_param"]);

export const requestedWorkspaceOf = (query: string | null | undefined) =>
  new URLSearchParams(query ?? "").get(WORKSPACE_PARAM) || null;

export const requestedWorkspace = async () => {
  const state = await getOAuthProviderState();
  return requestedWorkspaceOf(state?.query);
};

export interface GrantWorkspace {
  organizationId: string;
  role: MemberRole;
  slug: string;
}

const membershipsOf = async (userId: string): Promise<GrantWorkspace[]> => {
  const rows = await db
    .select({ organizationId: member.organizationId, role: member.role, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt), asc(member.id));
  return rows.map((row) => ({ ...row, role: strongestRole(row.role) }));
};

/** With none named, their only workspace; null otherwise: the person picks one first. */
export const grantWorkspace = async (
  userId: string,
  requested: string | null,
): Promise<GrantWorkspace | null> => {
  const memberships = await membershipsOf(userId);
  if (requested !== null) {
    return memberships.find((membership) => membership.slug === requested) ?? null;
  }
  const [only] = memberships;
  return memberships.length === 1 && only ? only : null;
};

export const needsWorkspacePick = async (userId: string, requested: string | null) =>
  (await grantWorkspace(userId, requested)) === null;

export const authorizeWithWorkspace = (signedQuery: string, workspace: string): string => {
  const params = new URLSearchParams(signedQuery);
  for (const name of SIGNING_PARAMS) {
    params.delete(name);
  }
  params.set(WORKSPACE_PARAM, workspace);
  return `/api/auth/oauth2/authorize?${params.toString()}`;
};
