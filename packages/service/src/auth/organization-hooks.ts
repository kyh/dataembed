/**
 * What happens to a workspace's own data when better-auth changes its organization (wired as
 * `organizationHooks` and `hooks` in `auth.ts`):
 * - an invitation grants admin or member, never owner (an owner promotes a member instead);
 * - a workspace's name is one line of at most 60 characters (it is shown in invitation emails);
 * - only owners and admins see a workspace's invitations: an invitation's id accepts it, so a
 *   member who could read it could sign up as the invited address and join in their place;
 * - a person is a member of a workspace at most once: accepting an invitation to a workspace they
 *   are in is refused, and an accepted invitation cancels the other pending ones to that address;
 *   a new invitation cancels the expired ones it replaces, so the list keeps one per address;
 * - a removed member's API keys are revoked — keys act for the person who made them — and so are
 *   the keys of a member who leaves on their own (`/organization/leave` skips better-auth's
 *   member-removal hooks, so `auth.ts` catches it with an after hook); either way the
 *   workspace's pending invitations to their address are cancelled, so they rejoin only through
 *   a new one;
 * - a deleted workspace's managed schema (`ws_…`, its People, Companies, Deals and custom
 *   objects) is dropped and its connected sources' pools are closed. The data-source rows are
 *   read before the delete (the cascade removes them) and acted on after it succeeded.
 */
import {
  collapseDisplayText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { and, eq, isNull, lte, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { invitation } from "@repo/db/drizzle-schema-auth";
import { APIError } from "better-auth/api";
import { z } from "zod";

import { closeDataSourcePool } from "../crm/adapters";
import type { DataSourceRow } from "../crm/dto";
import { createManagedSchemaManager } from "../datasource/managed/schema-manager";
import { isWorkspaceMember } from "../workspace/membership";
import { isAdminRole } from "../workspace/workspace-context";

const schemaManager = createManagedSchemaManager();

/** Data sources of workspaces being deleted, read before the cascade removes them. */
const pendingTeardowns = new Map<string, DataSourceRow[]>();

const INVITABLE_ROLES: ReadonlySet<string> = new Set(["admin", "member"]);

/**
 * Refuses an invitation for any role but exactly `admin` or `member` (`beforeCreateInvitation`):
 * nobody joins as an owner; an owner promotes a member once they joined.
 */
export const assertInvitableRole = (role: string) => {
  if (!INVITABLE_ROLES.has(role)) {
    throw new APIError("BAD_REQUEST", {
      message:
        "Invite people as an admin or a member. An owner can make them an owner once they've joined.",
    });
  }
};

/**
 * A workspace name as stored: on one line (`collapseDisplayText`); BAD_REQUEST when that leaves it
 * empty or longer than `WORKSPACE_NAME_MAX_LENGTH` (`beforeCreateOrganization`,
 * `beforeUpdateOrganization`).
 */
export const storableWorkspaceName = (name: string) => {
  const normalized = collapseDisplayText(name);
  if (normalized.length === 0 || normalized.length > WORKSPACE_NAME_MAX_LENGTH) {
    throw new APIError("BAD_REQUEST", {
      message: `Workspace names must be 1 to ${WORKSPACE_NAME_MAX_LENGTH} characters.`,
    });
  }
  return normalized;
};

/**
 * better-auth's endpoints that return a workspace's invitations, ids included, to its members:
 * `hooks.before` in `auth.ts` keeps them to owners and admins (`invitationListingTargets`, then
 * `assertSeesInvitations`). The other endpoints that return an invitation id are safe as they
 * are: `list-user-invitations` requires a verified email (and lists only the caller's own),
 * `get-invitation` answers only its recipient, and `set-active` returns the organization alone.
 */
const INVITATION_LISTING_PATH_LIST = [
  "/organization/get-full-organization",
  "/organization/list-invitations",
] as const;
export type InvitationListingPath = (typeof INVITATION_LISTING_PATH_LIST)[number];
const INVITATION_LISTING_PATHS: ReadonlySet<string> = new Set(INVITATION_LISTING_PATH_LIST);

export const isInvitationListingPath = (path: string): path is InvitationListingPath =>
  INVITATION_LISTING_PATHS.has(path);

/** The workspace a request's query names (better-auth's organization endpoints take either). */
export const organizationQuerySchema = z
  .object({ organizationId: z.string().optional(), organizationSlug: z.string().optional() })
  .nullish();
export type OrganizationQuery = z.infer<typeof organizationQuerySchema>;

/** The refusal a plain member gets, and anyone whose request names no workspace we can tell. */
export const invitationsForbidden = () =>
  new APIError("FORBIDDEN", { message: "Only workspace admins can see pending invitations." });

/**
 * The workspaces a request to one of `INVITATION_LISTING_PATHS` reads, as the endpoint itself
 * picks them (a falsy key counts as absent, as it does there):
 * - `list-invitations` reads `organizationId`, else the session's active workspace. It ignores
 *   `organizationSlug`, so a slug never stands in for the workspace it actually lists.
 * - `get-full-organization` reads `organizationSlug`, else `organizationId`, else the active one.
 *   Every workspace the query names is checked (a slug resolved to its id); a slug that names no
 *   workspace is FORBIDDEN rather than guessed at.
 */
export const invitationListingTargets = async (
  path: InvitationListingPath,
  named: OrganizationQuery,
  activeOrganizationId: string | null,
): Promise<string[]> => {
  if (path === "/organization/list-invitations") {
    const target = named?.organizationId || activeOrganizationId;
    return target ? [target] : [];
  }
  const targets: string[] = [];
  if (named?.organizationId) {
    targets.push(named.organizationId);
  }
  if (named?.organizationSlug) {
    const bySlug = await db.query.organization.findFirst({
      columns: { id: true },
      where: { slug: named.organizationSlug },
    });
    if (!bySlug) {
      throw invitationsForbidden();
    }
    targets.push(bySlug.id);
  }
  if (targets.length === 0 && activeOrganizationId) {
    targets.push(activeOrganizationId);
  }
  return targets;
};

/**
 * FORBIDDEN when `userId` is a plain member of any of `organizationIds`. Someone outside a
 * workspace passes here: better-auth then refuses them with its own error.
 */
export const assertSeesInvitations = async (organizationIds: readonly string[], userId: string) => {
  for (const organizationId of organizationIds) {
    const membership = await db.query.member.findFirst({
      columns: { role: true },
      where: { organizationId, userId },
    });
    if (membership && !isAdminRole(membership.role)) {
      throw invitationsForbidden();
    }
  }
};

/** A session's active organization (the organization plugin's field, absent from its type). */
export const activeOrganizationSchema = z.object({
  activeOrganizationId: z.string().min(1).nullish(),
});

/** Refuses an invitation to a workspace the person already belongs to (`beforeAcceptInvitation`). */
export const assertNotAMember = async (organizationId: string, userId: string) => {
  if (await isWorkspaceMember(organizationId, userId)) {
    throw new APIError("BAD_REQUEST", { message: "You're already a member of this workspace." });
  }
};

/** The workspace's pending invitations to `email` (case-insensitively). */
const pendingInvitationsTo = (organizationId: string, email: string) =>
  and(
    eq(invitation.organizationId, organizationId),
    eq(sql`lower(${invitation.email})`, email.toLowerCase()),
    eq(invitation.status, "pending"),
  );

/** The workspace's pending invitations to `email` (case-insensitively), but `keepId`. */
const otherPendingInvitations = (organizationId: string, email: string, keepId: string) =>
  and(pendingInvitationsTo(organizationId, email), ne(invitation.id, keepId));

/** After an invitation was accepted: the workspace's other pending invitations to that address. */
export const cancelOtherInvitations = async (accepted: {
  email: string;
  id: string;
  organizationId: string;
}) => {
  await db
    .update(invitation)
    .set({ status: "canceled" })
    .where(otherPendingInvitations(accepted.organizationId, accepted.email, accepted.id));
};

/**
 * After an invitation was created: the expired ones to that address it replaces (better-auth
 * leaves them pending), so the workspace keeps one invitation per address whatever the client
 * does. Unexpired ones stay: better-auth refuses a second one while one is live.
 */
export const cancelReplacedInvitations = async (created: {
  email: string;
  id: string;
  organizationId: string;
}) => {
  await db
    .update(invitation)
    .set({ status: "canceled" })
    .where(
      and(
        otherPendingInvitations(created.organizationId, created.email, created.id),
        // A JS date, compared the way better-auth stores and checks it (`timestamp` in UTC).
        lte(invitation.expiresAt, new Date()),
      ),
    );
};

/**
 * After someone was removed from a workspace or left it: its pending invitations to their address.
 * Accepting cancels the others, but two accepts racing can leave one pending (better-auth puts
 * the loser's back after the winner's cancelled the rest), and it would let them rejoin without
 * a new invitation.
 */
export const cancelPendingInvitationsFor = async (organizationId: string, email: string) => {
  await db
    .update(invitation)
    .set({ status: "canceled" })
    .where(pendingInvitationsTo(organizationId, email));
};

/** `cancelPendingInvitationsFor` the person `userId` (`/organization/leave` names only them). */
export const cancelPendingInvitationsOfUser = async (organizationId: string, userId: string) => {
  const person = await db.query.user.findFirst({ columns: { email: true }, where: { id: userId } });
  if (person) {
    await cancelPendingInvitationsFor(organizationId, person.email);
  }
};

/** Revokes every key `userId` created in the workspace (they were removed from it). */
export const revokeMemberApiKeys = async (organizationId: string, userId: string) => {
  await db
    .update(apiKey)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(apiKey.organizationId, organizationId),
        eq(apiKey.createdBy, userId),
        isNull(apiKey.revokedAt),
      ),
    );
};

/**
 * What `/organization/leave` returns on success: the membership that ended (on failure it returns
 * an error, which doesn't parse).
 */
export const leftMembershipSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1),
});

/** Before a workspace is deleted: remembers its data sources (the delete cascades to them). */
export const prepareWorkspaceTeardown = async (organizationId: string) => {
  pendingTeardowns.set(
    organizationId,
    await db.query.dataSource.findMany({ where: { organizationId } }),
  );
};

/**
 * After a workspace was deleted: drops its managed schema and closes its connected sources'
 * pools. Failures are logged; the workspace is gone either way.
 */
export const tearDownWorkspace = async (organizationId: string) => {
  const sources = pendingTeardowns.get(organizationId) ?? [];
  pendingTeardowns.delete(organizationId);
  for (const source of sources) {
    try {
      await (source.kind === "managed" && source.managedSchema
        ? schemaManager.dropSchema(source.managedSchema)
        : closeDataSourcePool(source));
    } catch (error) {
      console.error(`[auth] tearing down data source ${source.id} of a deleted workspace`, error);
    }
  }
};
