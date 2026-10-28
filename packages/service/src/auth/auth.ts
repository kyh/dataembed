import type { User } from "better-auth";
import {
  displayName,
  emailLocalPart,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionSchema, user as userSchema } from "@repo/db/drizzle-schema-auth";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
// The default adapter entry reads `db._.fullSchema`, gone in drizzle 1.0; relations-v2 reads `db._.relations`.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { nextCookies } from "better-auth/next-js";
import { admin, oAuthProxy, organization } from "better-auth/plugins";

import { createPersonalWorkspace } from "../crm/team";
import { env } from "../env";
import { revokePersonGrants } from "../oauth/connected-apps";
import { APP_URL } from "./app-url";
import { clientIpConfig, SPOOFABLE_CLIENT_IP_WARNING } from "./client-ip";
import { DISABLED_OAUTH_PATHS, oauthPlugins } from "./oauth";
import { sendEmail } from "./send-email";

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
export const trustedOrigins = [APP_URL];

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

/** Sign-up makes the person their own workspace (`createPersonalWorkspace`), active at once. */
const createSignUpWorkspace = async (user: User) => {
  try {
    const personal = await createPersonalWorkspace(user);
    await backfillActiveOrganization(user.id, personal.id);
  } catch (error) {
    // Keep data consistent: a user with no organization can't use the app.
    await db.delete(userSchema).where(eq(userSchema.id, user.id));
    throw error;
  }
};

/**
 * The organization plugin keeps the workspace tables (`organization`, `member`, `invitation`) and
 * the session's active workspace (`activeOrganizationId`). Its endpoints are all disabled: the
 * workspace and its team change through the `workspace.*` procedures (`crm/team.ts`), which
 * people, the copilot and API keys alike call.
 */
const workspaces = organization();

/** Every `/organization/*` endpoint: they answer 404. */
export const DISABLED_ORGANIZATION_PATHS = Object.values(workspaces.endpoints).map(
  (endpoint) => endpoint.path,
);

/** better-auth for this app; made once, on first use (`getAuth`). */
const createAuth = () =>
  betterAuth({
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
    baseURL: APP_URL,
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
            await createSignUpWorkspace(user);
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
    disabledPaths: [...DISABLED_ORGANIZATION_PATHS, ...DISABLED_OAUTH_PATHS],
    emailAndPassword: {
      enabled: true,
      // Whoever reset the password shouldn't inherit what the account had connected: its sessions
      // end, and so do its apps' grants (with the keys made through them). Its other API keys stay:
      // they are the workspace's credentials, which an admin manages in Settings.
      onPasswordReset: async ({ user }) => {
        await revokePersonGrants(user.id);
      },
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          subject: "Reset your Dataembed password",
          text: `Click the link below to reset your Dataembed password:\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
          to: user.email,
        });
      },
    },
    plugins: [
      ...(oAuthProxyProductionUrl
        ? [oAuthProxy({ currentURL: APP_URL, productionURL: oAuthProxyProductionUrl })]
        : []),
      workspaces,
      admin(),
      ...oauthPlugins,
      nextCookies(),
    ],
    // Counters live in Postgres: the default in-memory store keeps per-instance counters, so on
    // serverless (Vercel) the effective limit multiplies across cold-started instances and resets
    // on every deploy. Each counter is per client IP and path. Every /api/auth path gets a generous
    // 100 requests/60 s; the paths that check credentials or send email get explicit, strict limits
    // against credential stuffing and mail bombing; session reads aren't counted at all (no write
    // per read). Rules resolve by the first matching key, so no broad wildcard sits next to
    // specific paths. The workspace procedures that send email or create workspaces are limited per
    // person on the same counters (`rate-limit.ts`).
    rateLimit: {
      customRules: {
        "/change-email": { max: 3, window: 300 },
        "/change-password": { max: 5, window: 60 },
        "/get-session": false,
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
    session: {
      additionalFields: {
        // The workspace picked for the OAuth authorization in progress (`oauth/workspace-pick.ts`):
        // only `connectedApps.pickWorkspace` sets it.
        oauthWorkspaceId: {
          input: false,
          references: { field: "id", model: "organization", onDelete: "set null" },
          required: false,
          type: "string",
        },
      },
    },
    socialProviders,
    trustedOrigins,
  });

export type Auth = ReturnType<typeof createAuth>;
export type Session = Auth["$Infer"]["Session"];

let made: Auth | null = null;

/**
 * The app's better-auth, made on first use. Making it starts its plugins, and the OAuth provider
 * then seeds its protected resource's row (`oauth.ts`): so a build, which loads every route's
 * modules, touches no database, and the row is seeded by a server, for the origin it serves.
 */
export const getAuth = (): Auth => {
  made ??= createAuth();
  return made;
};
