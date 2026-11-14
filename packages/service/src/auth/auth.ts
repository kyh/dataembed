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
import type { EmailMessage } from "./send-email";
import { deliverEmail, EMAIL_MODE, emailModeWarning } from "./send-email";
import { assertSignUpAllowed } from "./sign-up-gate";

// Only proxy OAuth callbacks on Vercel deployments that know their
// production URL — never fall back to a foreign domain.
const oAuthProxyProductionUrl = process.env.VERCEL ? VERCEL_PRODUCTION_URL : null;

/** Off, the provider map stays undefined, so better-auth doesn't advertise GitHub at all. */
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
const emailWarning = emailModeWarning(EMAIL_MODE);
if (emailWarning) {
  console.warn(`[auth] ${emailWarning}`);
}
if (process.env.VERCEL && env.OPERATOR_EMAILS.size === 0) {
  console.warn(
    "[auth] OPERATOR_EMAILS is unset: sign-up is invite-only and nobody can let people in from the waitlist, so only invitations get in",
  );
}

/**
 * better-auth's verification endpoint awaits this, so a link that didn't go out fails the request:
 * the operator sees it and asks again.
 */
const sendVerificationLink = async (message: EmailMessage) => {
  const delivery = await deliverEmail(message);
  switch (delivery) {
    case "sent":
    case "logged": {
      return;
    }
    case "off":
    case "failed": {
      throw new Error(`The ${message.label} email didn't go out (${delivery}).`);
    }
    default: {
      throw delivery satisfies never;
    }
  }
};

/**
 * Off, better-auth gets no senders, so it refuses a reset or a verification up front rather than
 * promising a link, and the login page offers no reset.
 */
export const sendsEmail = EMAIL_MODE.kind !== "off";

export const clientAddressOf = (headers: Headers) =>
  getIP(headers, { advanced: { ipAddress: clientIp.ipAddress } });

// Its endpoints are all disabled: the workspace and its team change through `workspace.*`
// (`crm/team.ts`), which people, the copilot and API keys alike call.
const workspaces = organization();

export const DISABLED_ORGANIZATION_PATHS = Object.values(workspaces.endpoints).map(
  (endpoint) => endpoint.path,
);

// Keeps the `banned` columns and refuses a banned person a session. Its endpoints are disabled:
// `/admin/impersonate-user` would break the Privacy Policy, where only members see a workspace.
const operators = admin();

export const DISABLED_ADMIN_PATHS = Object.values(operators.endpoints).map(
  (endpoint) => endpoint.path,
);

const createAuth = () =>
  betterAuth({
    account: {
      // Nothing reads GitHub's token after sign-in, but the Privacy Policy says it is stored
      // encrypted. The key is the auth secret, not `DATA_ENCRYPTION_KEY`.
      encryptOAuthTokens: true,
    },
    advanced: {
      // Started at once but not awaited by the response (`startBackground`), so a reset request's time
      // doesn't tell whether the account exists.
      backgroundTasks: {
        handler: (task) => {
          startBackground(async () => {
            await task;
          }, "auth");
        },
      },
      defaultCookieAttributes: {
        // Half of the RPC route's CSRF defense (its origin check is the other): "none" re-opens CSRF for
        // every mutation. `secure` stays derived from baseURL, so the cookie still sets on http://localhost.
        sameSite: "lax",
      },
      ipAddress: clientIp.ipAddress,
    },
    baseURL: APP_URL,
    database: drizzleAdapter(db, {
      provider: "pg",
    }),
    databaseHooks: {
      // Names show in invitation emails: one line, at most 80 characters. Cut rather than refused on
      // sign-up, since GitHub supplies a name the person can't edit first; a blank one takes the
      // address's local part.
      user: {
        create: {
          // Its failure doesn't fail the sign-up: the app's entry then asks the person to make a workspace.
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
        // Tombstoned while the sessions still name the person: the delete nulls their `user_id`.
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
      // Whoever reset the password shouldn't inherit what the account connected: sessions and app grants
      // end. Other API keys stay: they're the workspace's credentials, which an admin manages.
      onPasswordReset: async ({ user }) => {
        await revokePersonGrants(user.id);
      },
      revokeSessionsOnPasswordReset: true,
      // Run in the background (`backgroundTasks`), so a failure reaches only the log, which
      // `deliverEmail` writes.
      sendResetPassword: sendsEmail
        ? async ({ user, url }) => {
            await deliverEmail({
              label: "password reset",
              subject: "Reset your Dataembed password",
              text: `Click the link below to reset your Dataembed password:\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
              to: user.email,
            });
          }
        : undefined,
    },
    // Operators verify their address before they act (`operators.ts`); nobody else is asked to.
    emailVerification: sendsEmail
      ? {
          sendVerificationEmail: async ({ user, url }) => {
            await sendVerificationLink({
              label: "verification",
              subject: "Verify your Dataembed email address",
              text: `Click the link below to verify your email address on Dataembed:\n\n${url}\n\nIf you didn't request this, you can safely ignore this email.`,
              to: user.email,
            });
          },
        }
      : undefined,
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
    // Counters live in Postgres: in memory they'd be per instance, so on Vercel the limit multiplies
    // across cold starts and resets on every deploy. Rules resolve by the first matching key, so no
    // broad wildcard sits next to specific paths; session reads aren't counted (no write per read).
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

// Made on first use: the OAuth provider seeds its resource's row on start, so a build (which loads
// every route's modules) touches no database.
export const getAuth = (): Auth => {
  made ??= createAuth();
  return made;
};
