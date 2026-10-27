/**
 * What happens to a workspace's own data when better-auth changes its organization (wired as
 * `organizationHooks` and `hooks` in `auth.ts`):
 * - an invitation grants admin or member, never owner (an owner promotes a member instead);
 * - a workspace's name is one line of at most 60 characters with something visible in it (it is
 *   shown in invitation emails, and typed to confirm deleting the workspace);
 * - only owners and admins see a workspace's invitations: an invitation's id accepts it, so a
 *   member who could read it could sign up as the invited address and join in their place;
 * - reading a workspace someone isn't in is refused before better-auth answers, which would
 *   first clear their session's active workspace (a link on another site could do it: these are
 *   GETs, with no origin check), and no GET under `/organization/` is answered to another site;
 * - only an owner removes an owner (better-auth refuses anyone else as "the only owner");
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
  hasVisibleText,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { and, eq, isNull, lte, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { apiKey } from "@repo/db/drizzle-schema";
import { invitation, member, user } from "@repo/db/drizzle-schema-auth";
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
 * empty, with nothing visible (only joiners, say: `hasVisibleText`) or longer than
 * `WORKSPACE_NAME_MAX_LENGTH` (`beforeCreateOrganization`, `beforeUpdateOrganization`).
 */
export const storableWorkspaceName = (name: string) => {
  const normalized = collapseDisplayText(name);
  if (!hasVisibleText(normalized) || normalized.length > WORKSPACE_NAME_MAX_LENGTH) {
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

/**
 * The refusal a plain member gets, and anyone whose request names no workspace we can tell: each
 * endpoint's own words (`get-full-organization` returns more than the invitations).
 */
export const invitationsForbidden = (path: InvitationListingPath) =>
  new APIError("FORBIDDEN", {
    message:
      path === "/organization/get-full-organization"
        ? "Only workspace admins can read the full workspace (it lists pending invitations). Use workspace.get and workspace.members instead."
        : "Only workspace admins can see pending invitations.",
  });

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
      throw invitationsForbidden(path);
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
 * workspace passes here: they are refused as an outsider (`assertReadsOwnWorkspace`), or by
 * better-auth.
 */
export const assertSeesInvitations = async (
  path: InvitationListingPath,
  organizationIds: readonly string[],
  userId: string,
) => {
  for (const organizationId of organizationIds) {
    const membership = await db.query.member.findFirst({
      columns: { role: true },
      where: { organizationId, userId },
    });
    if (membership && !isAdminRole(membership.role)) {
      throw invitationsForbidden(path);
    }
  }
};

/**
 * better-auth's endpoints that read one workspace and, when the caller isn't in it, clear their
 * session's active workspace before refusing. They are GETs, which better-auth runs without an
 * origin check, and a link on another site sends the session cookie (`SameSite=Lax`): it would
 * move a signed-in person out of their workspace (every open tab then reloads). `hooks.before` in
 * `auth.ts` refuses an outsider first (`workspaceReadTarget`, then `assertReadsOwnWorkspace`).
 */
const WORKSPACE_READ_PATH_LIST = [
  "/organization/get-full-organization",
  "/organization/get-organization",
] as const;
const WORKSPACE_READ_PATHS: ReadonlySet<string> = new Set(WORKSPACE_READ_PATH_LIST);

export const isWorkspaceReadPath = (path: string) => WORKSPACE_READ_PATHS.has(path);

/** The refusal of a query to a workspace read that names no workspace we can tell. */
export const unclearWorkspaceForbidden = () =>
  new APIError("FORBIDDEN", { message: "Name one workspace, by its id or its slug." });

/**
 * The workspace a request to one of the workspace reads reads, as the endpoint picks it:
 * `organizationSlug`, else `organizationId`, else the session's active one (a falsy key counts as
 * absent). Null when it names none, or none that exists: better-auth then answers null, or
 * refuses with ORGANIZATION_NOT_FOUND, before it clears anything.
 */
export const workspaceReadTarget = async (
  named: OrganizationQuery,
  activeOrganizationId: string | null,
) => {
  const slug = named?.organizationSlug;
  const id = named?.organizationId || activeOrganizationId;
  if (!slug && !id) {
    return null;
  }
  const found = await db.query.organization.findFirst({
    columns: { id: true },
    where: slug ? { slug } : { id: id ?? "" },
  });
  return found?.id ?? null;
};

/** FORBIDDEN, in our words, when `userId` isn't a member of the workspace `organizationId`. */
export const assertReadsOwnWorkspace = async (organizationId: string | null, userId: string) => {
  if (organizationId && !(await isWorkspaceMember(organizationId, userId))) {
    throw new APIError("FORBIDDEN", { message: "You're not a member of this workspace." });
  }
};

/**
 * A GET better-auth answers under `/organization/` that another site started (the browser's
 * `Sec-Fetch-Site: cross-site`). The app never reads these across sites, and some change the
 * session as they answer (see `WORKSPACE_READ_PATH_LIST`).
 */
export const isCrossSiteOrganizationRead = (path: string, request: Request | undefined) =>
  request?.method === "GET" &&
  path.startsWith("/organization/") &&
  request.headers.get("sec-fetch-site") === "cross-site";

export const crossSiteForbidden = () =>
  new APIError("FORBIDDEN", { message: "Workspaces can't be read from another site." });

/** What `/organization/remove-member` takes: a member's id or address, and the workspace. */
export const removeMemberBodySchema = z.object({
  memberIdOrEmail: z.string().min(1),
  organizationId: z.string().min(1).nullish(),
});
export type RemoveMemberBody = z.infer<typeof removeMemberBodySchema>;

/** Whether a better-auth role value (possibly a comma-separated list) includes owner. */
const includesOwner = (role: string) => role.split(",").some((part) => part.trim() === "owner");

/**
 * Refuses removing an owner to someone who isn't one, with its own code (better-auth refuses it
 * too, but as "you cannot leave the organization as the only owner"). Resolves the member the way
 * the endpoint does: an address (it has an "@") among the workspace's members, else a member id,
 * in `organizationId` or the session's active workspace. Anything it can't resolve is left to
 * better-auth's own errors.
 */
export const assertOwnerRemovesOwner = async (
  body: RemoveMemberBody,
  activeOrganizationId: string | null,
  userId: string,
) => {
  const organizationId = body.organizationId || activeOrganizationId;
  if (!organizationId) {
    return;
  }
  const caller = await db.query.member.findFirst({
    columns: { role: true },
    where: { organizationId, userId },
  });
  if (!caller) {
    return;
  }
  const [target] = await db
    .select({ role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(
        eq(member.organizationId, organizationId),
        body.memberIdOrEmail.includes("@")
          ? eq(sql`lower(${user.email})`, body.memberIdOrEmail.toLowerCase())
          : eq(member.id, body.memberIdOrEmail),
      ),
    )
    .limit(1);
  if (target && includesOwner(target.role) && !includesOwner(caller.role)) {
    throw new APIError("FORBIDDEN", {
      code: "ONLY_OWNERS_CAN_REMOVE_AN_OWNER",
      message: "Only owners can remove an owner.",
    });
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
 * After a workspace was deleted: drops its managed schema and forgets its connected sources'
 * pools (they drain after the response). Failures are logged; the workspace is gone either way.
 */
export const tearDownWorkspace = async (organizationId: string) => {
  const sources = pendingTeardowns.get(organizationId) ?? [];
  pendingTeardowns.delete(organizationId);
  for (const source of sources) {
    if (source.kind === "managed" && source.managedSchema) {
      try {
        await schemaManager.dropSchema(source.managedSchema);
      } catch (error) {
        console.error(`[auth] dropping the managed schema of a deleted workspace`, error);
      }
    } else {
      closeDataSourcePool(source);
    }
  }
};
