import type { User } from "better-auth";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { user as userSchema } from "@repo/db/drizzle-schema-auth";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin, oAuthProxy, organization } from "better-auth/plugins";

import { env } from "../env";
import { sendEmail } from "./send-email";
import { FALLBACK_ORGANIZATION_SLUG, isSlugCollision, slugify } from "./utils";

const baseUrl =
  env.BETTER_AUTH_URL ??
  (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : `http://localhost:${process.env.PORT ?? "3000"}`);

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

// Origins allowed to drive authenticated requests. Consumed by better-auth's
// own Origin checks; the RPC route runs the equivalent check itself against its
// own origin (see `apps/web/src/app/api/orpc/[[...rest]]/route.ts`).
export const trustedOrigins = [baseUrl];

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  baseURL: baseUrl,
  plugins: [
    ...(oAuthProxyProductionUrl
      ? [oAuthProxy({ currentURL: baseUrl, productionURL: oAuthProxyProductionUrl })]
      : []),
    organization(),
    admin(),
    nextCookies(),
  ],
  socialProviders,
  emailAndPassword: {
    enabled: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your Dataembed password",
        text: `Click the link below to reset your Dataembed password:\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
      });
    },
  },
  trustedOrigins,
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
  },
  // Persist rate-limit counters in Postgres. The default in-memory store keeps
  // per-instance counters, so on serverless (Vercel) the effective limit
  // multiplies across cold-started instances and resets on every deploy. 10
  // requests/60s per IP throttles credential-stuffing against the auth routes.
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 10,
  },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await createDefaultOrganization(user);
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          return await setActiveOrganization(session);
        },
      },
    },
  },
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
    where: (organization, { eq }) => eq(organization.slug, slug),
  });
  return org ? generateAvailableSlug(baseSlug, attempt + 1) : slug;
};

const MAX_SLUG_ATTEMPTS = 3;

/**
 * Creates the personal org, retrying on a slug collision. generateAvailableSlug
 * checks availability then inserts, so two concurrent signups can compute the
 * same slug and one loses the unique constraint — a fresh slug on retry clears
 * it. Bounded so a genuinely stuck slug can't loop forever.
 */
const createPersonalOrganization = async (user: User) => {
  // A name in a script with no ASCII base ("李明") slugifies to "", which would
  // create an organization at the unroutable /dashboard/. Signup has no user to
  // prompt, so fall back to a generic base and let them rename it later.
  const baseSlug = slugify(user.name) || FALLBACK_ORGANIZATION_SLUG;

  for (let attempt = 1; ; attempt++) {
    const slug = await generateAvailableSlug(baseSlug);
    try {
      return await auth.api.createOrganization({
        body: {
          userId: user.id,
          name: "Personal Organization",
          slug,
          metadata: {
            personal: true,
          },
        },
      });
    } catch (err) {
      if (attempt < MAX_SLUG_ATTEMPTS && isSlugCollision(err)) {
        continue;
      }
      throw err;
    }
  }
};

const createDefaultOrganization = async (user: User) => {
  try {
    await createPersonalOrganization(user);
  } catch (err) {
    // Keep data consistent: a user with no organization can't use the app.
    await db.delete(userSchema).where(eq(userSchema.id, user.id));
    throw err;
  }
};

/**
 * Sets the active organization for a user session
 * Finds the first organization the user is a member of and sets it as active
 * @param session - The session object containing the user ID
 * @returns Promise<object> - Session data with activeOrganizationId set
 */
const setActiveOrganization = async (session: { userId: string }) => {
  const firstOrg = await db.query.member.findFirst({
    where: (member, { eq }) => eq(member.userId, session.userId),
  });

  return {
    data: {
      ...session,
      activeOrganizationId: firstOrg?.organizationId,
    },
  };
};
