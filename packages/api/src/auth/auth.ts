import type { User } from "better-auth";
import { cache } from "react";
import { headers } from "next/headers";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { user as userSchema } from "@repo/db/drizzle-schema-auth";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin, oAuthProxy, organization } from "better-auth/plugins";

import { sendEmail } from "./send-email";
import { slugify } from "./utils";

const baseUrl =
  process.env.BETTER_AUTH_URL ??
  (process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : `http://localhost:${process.env.PORT ?? "3000"}`);

const secret = process.env.BETTER_AUTH_SECRET;
if (!secret) {
  throw new Error("BETTER_AUTH_SECRET must be set — refusing to run auth with an empty secret");
}

// Only proxy OAuth callbacks on Vercel deployments that know their
// production URL — never fall back to a foreign domain.
const oAuthProxyProductionUrl =
  process.env.VERCEL && process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : null;

const githubClientId = process.env.GITHUB_CLIENT_ID;
const githubClientSecret = process.env.GITHUB_CLIENT_SECRET;

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  baseURL: baseUrl,
  secret,
  plugins: [
    ...(oAuthProxyProductionUrl
      ? [oAuthProxy({ currentURL: baseUrl, productionURL: oAuthProxyProductionUrl })]
      : []),
    organization(),
    admin(),
    nextCookies(),
  ],
  ...(githubClientId && githubClientSecret
    ? {
        socialProviders: {
          github: {
            clientId: githubClientId,
            clientSecret: githubClientSecret,
          },
        },
      }
    : {}),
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
  trustedOrigins: [baseUrl],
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
 * Cached function to get the current user session
 * Uses React cache to avoid unnecessary re-fetching
 * @returns Promise<Session | null> - The current user session or null if not authenticated
 */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

export const getOrganization = cache(
  async (query: {
    organizationId?: string | undefined;
    organizationSlug?: string | undefined;
    membersLimit?: string | number | undefined;
  }) =>
    auth.api.getFullOrganization({
      query,
      headers: await headers(),
    }),
);

/**
 * Creates a default personal organization for a new user
 * Generates a unique slug and creates the organization
 * If organization creation fails, the user is deleted to maintain data consistency
 * @param user - The user object for whom to create the organization
 * @throws Error if organization creation fails
 */
const createDefaultOrganization = async (user: User) => {
  /**
   * Generates an available organization slug by checking for conflicts
   * Recursively adds numbers to the slug until a unique one is found
   * @param slug - The base slug to check
   * @param attempt - The current attempt number for uniqueness
   * @returns Promise<string> - A unique, available slug
   */
  const generateAvailableSlug = async (slug: string, attempt = 0) => {
    const org = await db.query.organization.findFirst({
      where: (organization, { eq }) => eq(organization.slug, slug),
    });
    if (org) {
      return generateAvailableSlug(slug + `-${attempt + 1}`, attempt + 1);
    }
    return slug;
  };

  const slug = await generateAvailableSlug(slugify(user.name));

  try {
    await auth.api.createOrganization({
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
    // If organization creation fails, delete the user to maintain data consistency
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
