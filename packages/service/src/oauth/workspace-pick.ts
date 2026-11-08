/**
 * Which workspace an OAuth grant is for: picked per authorization and carried in the
 * authorization request itself (its `workspace` parameter, the workspace's slug), never in the
 * session or the person's last-used workspace.
 *
 * - The provider keeps a parameter it doesn't know through every step of the flow (its
 *   authorization query passes unknown keys through), so the pick is part of the query it signs
 *   for the consent page, and of the one the consent comes back with; the steps read it from the
 *   request's state (`getOAuthProviderState`) or the signed query.
 * - A person with one workspace grants for it, with no picker. A request that names none of the
 *   person's workspaces, from someone with several (or none), stops at `/oauth/workspace`
 *   (`needsWorkspacePick`). Picking one starts the authorization again with the same parameters
 *   and `workspace=<slug>` (`authorizeWithWorkspace`): a signed query can't take a parameter
 *   more, and the provider's `/oauth2/continue` takes none, so the pick enters as a new
 *   request, which the provider checks again from the start.
 * - The grant's workspace (`grantWorkspace`) is the consent's reference, what the consent page
 *   shows, and what its guard checks the scopes against (`consent-guard.ts`): always the
 *   request's own, while the person is a member of it.
 */
import { getOAuthProviderState } from "@better-auth/oauth-provider";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization } from "@repo/db/drizzle-schema-auth";

import { strongestRole } from "../workspace/workspace-context";

/** The authorization request's parameter naming the workspace the grant is for, by slug. */
export const WORKSPACE_PARAM = "workspace";

/** The provider's signing parameters: the signature, its expiry and better-auth's own (`ba_*`). */
const SIGNING_PARAMS = new Set(["sig", "exp", "ba_iat", "ba_pl", "ba_param"]);

/** The workspace an authorization query names (`WORKSPACE_PARAM`), if any. */
export const requestedWorkspaceOf = (query: string | null | undefined) =>
  new URLSearchParams(query ?? "").get(WORKSPACE_PARAM) || null;

/** The workspace the authorization this request is a step of names, if any. */
export const requestedWorkspace = async () => {
  const state = await getOAuthProviderState();
  return requestedWorkspaceOf(state?.query);
};

/** The workspace a grant is for, with the person's role there. */
export interface GrantWorkspace {
  organizationId: string;
  role: MemberRole;
  slug: string;
}

/** The person's workspaces, oldest membership first. */
const membershipsOf = async (userId: string): Promise<GrantWorkspace[]> => {
  const rows = await db
    .select({ organizationId: member.organizationId, role: member.role, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId))
    .orderBy(asc(member.createdAt), asc(member.id));
  return rows.map((row) => ({ ...row, role: strongestRole(row.role) }));
};

/**
 * The workspace the grant being made is for: the one the request names (`requested`, a slug),
 * while the person is a member of it; with none named, their only workspace. Null otherwise: the
 * person picks one first.
 */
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

/** Whether the authorization must stop at the workspace picker (`grantWorkspace` finds none). */
export const needsWorkspacePick = async (userId: string, requested: string | null) =>
  (await grantWorkspace(userId, requested)) === null;

/**
 * The authorization a signed query is for, started again for `workspace`: its parameters
 * without the provider's signing ones, and `workspace=<slug>`. The picker's link: the provider
 * checks the whole request again, and the pick rides in its query from there on.
 */
export const authorizeWithWorkspace = (signedQuery: string, workspace: string): string => {
  const params = new URLSearchParams(signedQuery);
  for (const name of SIGNING_PARAMS) {
    params.delete(name);
  }
  params.set(WORKSPACE_PARAM, workspace);
  return `/api/auth/oauth2/authorize?${params.toString()}`;
};
