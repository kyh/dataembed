import {
  displayName,
  emailLocalPart,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import { db } from "@repo/db/drizzle-client";
import { betterAuth } from "better-auth";
import { APIError, getIP } from "better-auth/api";
// The default adapter entry reads `db._.fullSchema`, gone in drizzle 1.0; relations-v2 reads `db._.relations`.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { nextCookies } from "better-auth/next-js";
import { admin, oAuthProxy, organization } from "better-auth/plugins";

import { retireSessions } from "../agent/retire";
import { deploymentAgentRuntime } from "../agent/runtime";
import { createPersonalWorkspace } from "../crm/team";
import { env } from "../env";
import { revokePersonGrants } from "../oauth/connected-apps";
import { startBackground } from "../background";
import { APP_URL, VERCEL_PRODUCTION_URL } from "./app-url";
import { clientIpConfig, SPOOFABLE_CLIENT_IP_WARNING } from "./client-ip";
import { DISABLED_OAUTH_PATHS, oauthPlugins } from "./oauth";
import { sendEmail, sendsFromTestSender, TEST_SENDER_WARNING } from "./send-email";
import { assertSignUpAllowed } from "./sign-up-gate";

// Only proxy OAuth callbacks on Vercel deployments that know their
// production URL — never fall back to a foreign domain.
const oAuthProxyProductionUrl = process.env.VERCEL ? VERCEL_PRODUCTION_URL : null;

/**
 * Whether "Continue with GitHub" is on: both halves of its credentials are set. Off, the provider
 * map stays undefined, so better-auth doesn't advertise the provider at all.
 */
export const githubSignInEnabled = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

const socialProviders = githubSignInEnabled
  ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } }
  : undefined;

const clientIp = clientIpConfig({
  header: env.AUTH_CLIENT_IP_HEADER,
  trustedProxies: env.AUTH_TRUSTED_PROXIES,
  vercel: Boolean(process.env.VERCEL),
});
if (clientIp.spoofable && process.env.NODE_ENV === "production") {
  console.warn(`[auth] ${SPOOFABLE_CLIENT_IP_WARNING}`);
}
if (sendsFromTestSender(env)) {
  console.warn(`[auth] ${TEST_SENDER_WARNING}`);
}
if (process.env.VERCEL && env.OPERATOR_EMAILS.size === 0) {
  console.warn(
    "[auth] OPERATOR_EMAILS is unset: sign-up is invite-only and nobody can let people in from the waitlist, so only invitations get in",
  );
}

/**
 * The address a request comes from, as better-auth's own rate limits read it (`client-ip.ts`);
 * null when none can be trusted.
 */
export const clientAddressOf = (headers: Headers) =>
  getIP(headers, { advanced: { ipAddress: clientIp.ipAddress } });

/**
 * The organization plugin keeps the workspace tables (`organization`, `member`, `invitation`) and
 * the session's active workspace (`activeOrganizationId`), which here is only the workspace the
 * person used last, where the app's entry opens (`resolve-workspace.ts`). Its endpoints are all
 * disabled: the workspace and its team change through the `workspace.*` procedures
 * (`crm/team.ts`), which people, the copilot and API keys alike call.
 */
const workspaces = organization();

/** Every `/organization/*` endpoint: they answer 404. */
export const DISABLED_ORGANIZATION_PATHS = Object.values(workspaces.endpoints).map(
  (endpoint) => endpoint.path,
);

/**
 * The admin plugin keeps the person's `banned` columns and refuses a banned person a session. Its
 * endpoints are all disabled: nothing here works across workspaces, and the Privacy Policy says a
 * workspace is visible only to its members, its API keys and its connected apps, which
 * `/admin/impersonate-user` would break.
 */
const operators = admin();

/** Every `/admin/*` endpoint: they answer 404. */
export const DISABLED_ADMIN_PATHS = Object.values(operators.endpoints).map(
  (endpoint) => endpoint.path,
);

/** better-auth for this app; made once, on first use (`getAuth`). */
const createAuth = () =>
  betterAuth({
    account: {
      // Nothing reads GitHub's token after sign-in, but the Privacy Policy says it is stored
      // encrypted. The key is the auth secret, not `DATA_ENCRYPTION_KEY`.
      encryptOAuthTokens: true,
    },
    advanced: {
      // What better-auth hands off (the reset email, pruning the rate-limit table, revoking the
      // OAuth tokens tied to a session that ends) starts at once but isn't awaited by the response:
      // `startBackground` keeps it alive past it (`after()`). So a reset request's time doesn't
      // tell whether the account exists.
      backgroundTasks: {
        handler: (task) => {
          startBackground(async () => {
            await task;
          }, "auth");
        },
      },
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
      // Names are one line of at most 80 characters (they appear in invitation emails), with
      // something visible in it. Cut rather than refused on sign-up, and a blank one replaced by the
      // address's local part: GitHub sign-in supplies a name the person can't edit first. A rename
      // to a blank name is refused.
      user: {
        create: {
          // Sign-up makes the person their first workspace, set up and ready (`createWorkspace`).
          // Its failure doesn't fail the sign-up, whose account stands: the app's entry then
          // opens the page where they make one, as for anyone left without a workspace.
          after: async (user) => {
            try {
              await createPersonalWorkspace(user);
            } catch (error) {
              console.error(
                "[auth] sign-up's workspace wasn't made; the person makes one from the app",
                error,
              );
            }
          },
          // Invite-only, a refused sign-up stops here, with a password or with GitHub alike.
          before: async (user) => {
            await assertSignUpAllowed(user.email);
            const name = displayName(user.name, PERSON_NAME_MAX_LENGTH);
            return {
              data: {
                ...user,
                name: hasVisibleText(name)
                  ? name
                  : displayName(emailLocalPart(user.email), PERSON_NAME_MAX_LENGTH),
              },
            };
          },
        },
        // A closed account's agent sessions are retired with it, in every workspace: tombstoned
        // while they still name the person (the delete nulls their `user_id`), then deleted on
        // the platform after the response.
        delete: {
          before: async (user) => {
            await retireSessions(deploymentAgentRuntime(), { userId: user.id });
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
    disabledPaths: [
      ...DISABLED_ORGANIZATION_PATHS,
      ...DISABLED_ADMIN_PATHS,
      ...DISABLED_OAUTH_PATHS,
    ],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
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
    // Operators verify their address before they act (`operators.ts`); nobody else is asked to.
    emailVerification: {
      sendVerificationEmail: async ({ user, url }) => {
        await sendEmail({
          subject: "Verify your Dataembed email address",
          text: `Click the link below to verify your email address on Dataembed:\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
          to: user.email,
        });
      },
    },
    // Where a sign-in that can't finish on our pages lands with `?error=` (a GitHub sign-up the
    // gate refused among them): the register page explains it.
    onAPIError: { errorURL: "/auth/register" },
    // A tuple on both branches: an array spread here widens the list, and `Session` then loses the
    // fields the plugins add (`activeOrganizationId`, the admin plugin's `role` and `banned`).
    plugins: [
      ...(oAuthProxyProductionUrl
        ? ([oAuthProxy({ currentURL: APP_URL, productionURL: oAuthProxyProductionUrl })] as const)
        : ([] as const)),
      workspaces,
      operators,
      ...oauthPlugins(),
      nextCookies(),
    ],
    // Counters live in Postgres: the default in-memory store keeps per-instance counters, so on
    // serverless (Vercel) the effective limit multiplies across cold-started instances and resets
    // on every deploy. Each counter is per client IP and path. Every /api/auth path gets a generous
    // 100 requests/60 s; the paths that check credentials or send email get explicit, strict limits
    // against credential stuffing and mail bombing; session reads aren't counted at all (no write
    // per read). Rules resolve by the first matching key, so no broad wildcard sits next to
    // specific paths. The procedures that send email, create workspaces, mint keys or connect to a
    // host are limited per person, and each credential's requests per minute, on the same counters
    // (`rate-limit.ts`).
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
    socialProviders,
  });

type Auth = ReturnType<typeof createAuth>;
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
