import type { User } from "better-auth";
import {
  displayName,
  emailLocalPart,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
  WORKSPACE_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionSchema, user as userSchema } from "@repo/db/drizzle-schema-auth";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
// The default adapter entry reads `db._.fullSchema`, gone in drizzle 1.0; relations-v2 reads `db._.relations`.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { nextCookies } from "better-auth/next-js";
import { admin, oAuthProxy, organization } from "better-auth/plugins";

import { env } from "../env";
import { clientIpConfig, SPOOFABLE_CLIENT_IP_WARNING } from "./client-ip";
import { INVITATION_EXPIRES_IN_SECONDS, sendInvitationEmail } from "./invitation-email";
import {
  activeOrganizationSchema,
  assertInvitableRole,
  assertNotAMember,
  assertOwnerRemovesOwner,
  assertReadsOwnWorkspace,
  assertSeesInvitations,
  cancelOtherInvitations,
  cancelPendingInvitationsFor,
  cancelPendingInvitationsOfUser,
  cancelReplacedInvitations,
  crossSiteForbidden,
  invitationListingTargets,
  invitationsForbidden,
  isCrossSiteOrganizationRead,
  isInvitationListingPath,
  isWorkspaceReadPath,
  leftMembershipSchema,
  organizationQuerySchema,
  prepareWorkspaceTeardown,
  removeMemberBodySchema,
  revokeMemberApiKeys,
  storableWorkspaceName,
  tearDownWorkspace,
  unclearWorkspaceForbidden,
  workspaceReadTarget,
} from "./organization-hooks";
import { ensurePersonalMembership } from "./personal-workspace";
import { sendEmail } from "./send-email";
import { FALLBACK_ORGANIZATION_SLUG, isSlugCollision, slugify } from "./utils";

const deploymentUrl = () => {
  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return `http://localhost:${process.env.PORT ?? "3000"}`;
};

const baseUrl = env.BETTER_AUTH_URL ?? deploymentUrl();

// Only proxy OAuth callbacks on Vercel deployments that know their
// production URL — never fall back to a foreign domain.
const oAuthProxyProductionUrl =
  process.env.VERCEL && process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : null;

const githubClientId = env.GITHUB_CLIENT_ID;
const githubClientSecret = env.GITHUB_CLIENT_SECRET;

// GitHub sign-in is optional: without credentials the provider map stays
// undefined so better-auth doesn't advertise the provider at all.
const socialProviders =
  githubClientId && githubClientSecret
    ? {
        github: {
          clientId: githubClientId,
          clientSecret: githubClientSecret,
        },
      }
    : undefined;

const clientIp = clientIpConfig({
  header: env.AUTH_CLIENT_IP_HEADER,
  trustedProxies: env.AUTH_TRUSTED_PROXIES,
  vercel: Boolean(process.env.VERCEL),
});
if (clientIp.spoofable && process.env.NODE_ENV === "production") {
  console.warn(`[auth] ${SPOOFABLE_CLIENT_IP_WARNING}`);
}

// Origins allowed to drive authenticated requests. Consumed by better-auth's
// own Origin checks; the RPC route runs the equivalent check itself against its
// own origin (see `apps/web/src/app/api/orpc/[[...rest]]/route.ts`).
export const trustedOrigins = [baseUrl];

const setActiveOrganization = async (session: { userId: string }) => {
  const firstOrg = await db.query.member.findFirst({
    where: { userId: session.userId },
  });

  return {
    data: {
      ...session,
      activeOrganizationId: firstOrg?.organizationId,
    },
  };
};

export const auth = betterAuth({
  advanced: {
    defaultCookieAttributes: {
      // Stated rather than left to better-auth's default because it is half of
      // the RPC endpoint's cross-site defense: a forged cross-SITE POST arrives
      // with no session and does nothing, and the origin check on the RPC route
      // covers the same-site cross-origin case `SameSite` keys past. Loosening
      // this to "none" re-opens CSRF for every mutation in the app. `secure`
      // stays unset so better-auth can keep deriving it from baseURL — pinning
      // it true would stop the cookie being set over http://localhost.
      sameSite: "lax",
    },
    // The client IP rate limits are keyed on (see client-ip.ts).
    ipAddress: clientIp.ipAddress,
  },
  baseURL: baseUrl,
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  databaseHooks: {
    session: {
      create: {
        before: async (session) => await setActiveOrganization(session),
      },
    },
    // Names are one line of at most 80 characters (they appear in invitation emails), with
    // something visible in it. Cut rather than refused on sign-up, and a blank one replaced by the
    // address's local part: GitHub sign-in supplies a name the person can't edit first. A rename
    // to a blank name is refused.
    user: {
      create: {
        after: async (user) => {
          // oxlint-disable-next-line no-use-before-define -- creating the org goes through auth.api, so the helper can only follow this config
          await createDefaultOrganization(user);
        },
        before: (user) => {
          const name = displayName(user.name, PERSON_NAME_MAX_LENGTH);
          return Promise.resolve({
            data: {
              ...user,
              name: hasVisibleText(name)
                ? name
                : displayName(emailLocalPart(user.email), PERSON_NAME_MAX_LENGTH),
            },
          });
        },
      },
      update: {
        before: (user) => {
          if (user.name === undefined) {
            return Promise.resolve();
          }
          const name = displayName(user.name, PERSON_NAME_MAX_LENGTH);
          if (!hasVisibleText(name)) {
            throw new APIError("BAD_REQUEST", {
              message: "Enter a name with at least one visible character.",
            });
          }
          return Promise.resolve({ data: { ...user, name } });
        },
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        subject: "Reset your Dataembed password",
        text: `Click the link below to reset your Dataembed password:\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
        to: user.email,
      });
    },
  },
  hooks: {
    // Leaving a workspace doesn't run `afterRemoveMember`, so the leaver's keys are revoked and
    // their pending invitations cancelled here (`authenticateApiKey` also refuses keys made
    // before their creator's current membership).
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/organization/leave") {
        return;
      }
      const left = leftMembershipSchema.safeParse(ctx.context.returned);
      if (left.success) {
        await revokeMemberApiKeys(left.data.organizationId, left.data.userId);
        await cancelPendingInvitationsOfUser(left.data.organizationId, left.data.userId);
      }
    }),
    // Guards in front of better-auth's organization endpoints (see `organization-hooks.ts`):
    // - no GET under `/organization/` is answered to another site;
    // - reading a workspace one isn't in is refused before better-auth clears the session's
    //   active workspace;
    // - only owners and admins see a workspace's invitations (see `INVITATION_LISTING_PATHS`);
    // - only an owner removes an owner.
    // Without a session, the endpoint's own check answers. Fails closed: a query we can't read
    // (a repeated parameter arrives as an array) or a slug that names no workspace is refused,
    // since we couldn't tell which workspace the endpoint would read.
    before: createAuthMiddleware(async (ctx) => {
      if (isCrossSiteOrganizationRead(ctx.path, ctx.request)) {
        throw crossSiteForbidden();
      }
      const reads = isWorkspaceReadPath(ctx.path);
      const removes = ctx.path === "/organization/remove-member";
      if (!reads && !removes && !isInvitationListingPath(ctx.path)) {
        return;
      }
      const session = await getSessionFromCtx(ctx);
      if (!session) {
        return;
      }
      const active = activeOrganizationSchema.safeParse(session.session);
      const activeOrganizationId = active.success
        ? (active.data.activeOrganizationId ?? null)
        : null;
      if (removes) {
        const body = removeMemberBodySchema.safeParse(ctx.body);
        if (body.success) {
          await assertOwnerRemovesOwner(body.data, activeOrganizationId, session.user.id);
        }
        return;
      }
      const query = organizationQuerySchema.safeParse(ctx.query);
      if (!query.success) {
        throw isInvitationListingPath(ctx.path)
          ? invitationsForbidden(ctx.path)
          : unclearWorkspaceForbidden();
      }
      if (reads) {
        await assertReadsOwnWorkspace(
          await workspaceReadTarget(query.data, activeOrganizationId),
          session.user.id,
        );
      }
      if (isInvitationListingPath(ctx.path)) {
        const targets = await invitationListingTargets(ctx.path, query.data, activeOrganizationId);
        await assertSeesInvitations(ctx.path, targets, session.user.id);
      }
    }),
  },
  plugins: [
    ...(oAuthProxyProductionUrl
      ? [oAuthProxy({ currentURL: baseUrl, productionURL: oAuthProxyProductionUrl })]
      : []),
    organization({
      invitationExpiresIn: INVITATION_EXPIRES_IN_SECONDS,
      organizationHooks: {
        afterAcceptInvitation: async ({ invitation }) => {
          await cancelOtherInvitations(invitation);
        },
        afterCreateInvitation: async ({ invitation }) => {
          await cancelReplacedInvitations(invitation);
        },
        afterDeleteOrganization: async ({ organization: deleted }) => {
          await tearDownWorkspace(deleted.id);
        },
        // A removed member's keys stop working at once (`authenticateApiKey` also checks), and
        // they rejoin only through a new invitation.
        afterRemoveMember: async ({ member, user: removed }) => {
          await revokeMemberApiKeys(member.organizationId, member.userId);
          await cancelPendingInvitationsFor(member.organizationId, removed.email);
        },
        beforeAcceptInvitation: async ({ invitation, user }) => {
          await assertNotAMember(invitation.organizationId, user.id);
        },
        beforeCreateInvitation: ({ invitation }) => {
          assertInvitableRole(invitation.role);
          return Promise.resolve();
        },
        beforeCreateOrganization: ({ organization: creating }) =>
          Promise.resolve({
            data: { ...creating, name: storableWorkspaceName(creating.name ?? "") },
          }),
        beforeDeleteOrganization: async ({ organization: deleting }) => {
          await prepareWorkspaceTeardown(deleting.id);
        },
        beforeUpdateOrganization: ({ organization: changes }) =>
          Promise.resolve(
            changes.name === undefined
              ? undefined
              : { data: { ...changes, name: storableWorkspaceName(changes.name) } },
          ),
      },
      sendInvitationEmail: async ({ email, id, inviter, organization: invitedTo, role }) => {
        await sendInvitationEmail(
          {
            email,
            id,
            inviterEmail: inviter.user.email,
            inviterEmailVerified: inviter.user.emailVerified,
            inviterName: inviter.user.name,
            role,
            workspaceName: invitedTo.name,
          },
          baseUrl,
        );
      },
    }),
    admin(),
    nextCookies(),
  ],
  // Counters live in Postgres: the default in-memory store keeps per-instance counters, so on
  // serverless (Vercel) the effective limit multiplies across cold-started instances and resets
  // on every deploy. Each counter is per client IP and path. Every /api/auth path gets a generous
  // 100 requests/60 s (a team page calls several organization endpoints per view); the paths
  // that check credentials or send email get explicit, strict limits against credential
  // stuffing and mail bombing; session reads aren't counted at all (no write per read). Rules
  // resolve by the first matching key, so no broad wildcard sits next to specific paths.
  rateLimit: {
    customRules: {
      "/change-email": { max: 3, window: 300 },
      "/change-password": { max: 5, window: 60 },
      "/get-session": false,
      // Each workspace bootstraps a managed schema.
      "/organization/create": { max: 10, window: 3600 },
      // Sends an email.
      "/organization/invite-member": { max: 20, window: 60 },
      "/request-password-reset": { max: 3, window: 300 },
      "/reset-password": { max: 5, window: 60 },
      "/send-verification-email": { max: 3, window: 300 },
      "/sign-in/*": { max: 10, window: 60 },
      "/sign-up/*": { max: 5, window: 60 },
      // Checks the signed-in person's password.
      "/verify-password": { max: 5, window: 60 },
    },
    enabled: true,
    max: 100,
    storage: "database",
    window: 60,
  },
  socialProviders,
  trustedOrigins,
});

export type Auth = typeof auth;
export type Session = Auth["$Infer"]["Session"];

/**
 * Appends an incrementing suffix to the base slug until no organization claims
 * it. Availability is checked before the insert, so a concurrent signup can
 * still win the slug between check and insert — callers retry on collision.
 */
const generateAvailableSlug = async (baseSlug: string, attempt = 0): Promise<string> => {
  const slug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt}`;
  const org = await db.query.organization.findFirst({
    where: { slug },
  });
  return org ? generateAvailableSlug(baseSlug, attempt + 1) : slug;
};

const MAX_SLUG_ATTEMPTS = 3;

/** Who a personal workspace is made for. */
type WorkspaceOwner = Pick<User, "id" | "name">;

const WORKSPACE_NAME_SUFFIX = "'s workspace";

/**
 * "Ada Lovelace" → "Ada Lovelace's workspace"; a blank name gets "My workspace". On one line and
 * within the workspace name limit (a long name is cut), so the naming hooks never refuse it.
 */
const workspaceNameFor = (user: WorkspaceOwner) => {
  const name = displayName(user.name, WORKSPACE_NAME_MAX_LENGTH - WORKSPACE_NAME_SUFFIX.length);
  return hasVisibleText(name) ? `${name}${WORKSPACE_NAME_SUFFIX}` : "My workspace";
};

/**
 * Creates the user's first workspace (a better-auth organization), retrying on
 * a slug collision. generateAvailableSlug checks availability then inserts, so
 * two concurrent signups can compute the same slug and one loses the unique
 * constraint — a fresh slug on retry clears it. Bounded so a genuinely stuck
 * slug can't loop forever.
 */
const createPersonalOrganization = async (user: WorkspaceOwner) => {
  // A name in a script with no ASCII base ("李明") slugifies to "", which would
  // create an organization at the unroutable /dashboard/. Signup has no user to
  // prompt, so fall back to a generic base and let them rename it later.
  const baseSlug = slugify(user.name) || FALLBACK_ORGANIZATION_SLUG;

  for (let attempt = 1; ; attempt += 1) {
    const slug = await generateAvailableSlug(baseSlug);
    try {
      return await auth.api.createOrganization({
        body: {
          metadata: {
            personal: true,
          },
          name: workspaceNameFor(user),
          slug,
          userId: user.id,
        },
      });
    } catch (error) {
      if (attempt < MAX_SLUG_ATTEMPTS && isSlugCollision(error)) {
        continue;
      }
      throw error;
    }
  }
};

const backfillActiveOrganization = async (userId: string, organizationId: string) => {
  try {
    // better-auth defers this hook until the sign-up transaction commits. Email
    // sign-up creates its session inside that transaction, so
    // `session.create.before` ran before the organization existed.
    await db
      .update(sessionSchema)
      .set({ activeOrganizationId: organizationId })
      .where(and(eq(sessionSchema.userId, userId), isNull(sessionSchema.activeOrganizationId)));
  } catch (error) {
    // Swallowed so the caller's rollback can't delete a user whose organization
    // exists: `session.create.before` activates it on the next session.
    console.error("[auth] active organization backfill failed", error);
  }
};

const createDefaultOrganization = async (user: User) => {
  try {
    const personalOrganization = await createPersonalOrganization(user);
    await backfillActiveOrganization(user.id, personalOrganization.id);
  } catch (error) {
    // Keep data consistent: a user with no organization can't use the app.
    await db.delete(userSchema).where(eq(userSchema.id, user.id));
    throw error;
  }
};

/**
 * The membership of someone left without any workspace (theirs was deleted, or they were removed
 * from every one): a new personal workspace, created like the one sign-up makes. One per person
 * even under concurrent requests, and nobody waits for it holding an app-pool connection (see
 * `personal-workspace.ts`); someone who has a membership by then just gets their oldest one.
 */
export const ensurePersonalWorkspace = (person: WorkspaceOwner) =>
  ensurePersonalMembership(person.id, () => createPersonalOrganization(person));
