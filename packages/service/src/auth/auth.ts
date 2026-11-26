import { PASSWORD_MIN_LENGTH } from "@repo/contract/password";
import {
  displayName,
  emailLocalPart,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { betterAuth } from "better-auth";
import { APIError, getIP } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { oAuthProxy, organization } from "better-auth/plugins";

import { retireAgentSessions } from "../agent/retire";
import { deploymentAgentRuntime } from "../agent/runtime";
import { startBackground } from "../background";
import { revokePersonConnectedApps } from "../connected-app/connected-apps";
import { env } from "../env";
import { createPersonalWorkspace } from "../member/members";
import { APP_URL, VERCEL_PRODUCTION_URL } from "./app-url";
import { advancedDatabase, authDatabase, workspaceSchema } from "./auth-schema";
import { clientIpConfig, SPOOFABLE_CLIENT_IP_WARNING } from "./client-ip";
import { DISABLED_OAUTH_PATHS, oauthPlugins } from "./oauth-provider-plugin";
import type { EmailMessage } from "./send-email";
import { deliverEmail, EMAIL_MODE, emailModeWarning } from "./send-email";
import { assertSignUpAllowed } from "./sign-up-gate";

// WARNING: only proxy OAuth callbacks on Vercel deployments that know their production URL; never fall back to a foreign domain.
const oAuthProxyProductionUrl =
  process.env.VERCEL !== undefined && process.env.VERCEL !== "" ? VERCEL_PRODUCTION_URL : null;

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

if (
  process.env.VERCEL !== undefined &&
  process.env.VERCEL !== "" &&
  env.OPERATOR_EMAILS.size === 0
) {
  console.warn(
    "[auth] OPERATOR_EMAILS is unset: sign-up is invite-only and nobody can let people in from the waitlist, so only invitations get in",
  );
}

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
      const exhaustive: never = delivery;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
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

const workspacePlugin = organization({ schema: workspaceSchema });

export const DISABLED_WORKSPACE_PATHS = Object.values(workspacePlugin.endpoints).map(
  (endpoint) => endpoint.path,
);

/**
 * `verifyAddresses`: a password sign-up gets no session until its address is verified, so an
 * invitation or the sign-up gate never trusts an address nobody proved. Only a deployment that
 * delivers email can prove one, so that is the default.
 */
export const createAuth = ({ verifyAddresses = EMAIL_MODE.kind === "resend" } = {}) =>
  betterAuth({
    account: {
      encryptOAuthTokens: true,
    },
    advanced: {
      backgroundTasks: {
        handler: (task) => {
          startBackground(async () => {
            await task;
          }, "auth");
        },
      },
      database: advancedDatabase,
      ipAddress: clientIp.ipAddress,
    },
    baseURL: APP_URL,
    database: authDatabase(),
    databaseHooks: {
      user: {
        create: {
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
        delete: {
          before: async (user) => {
            await retireAgentSessions(deploymentAgentRuntime(), { userId: user.id });
          },
        },
        update: {
          before: async (user) => {
            if (user.name === undefined) {
              return await Promise.resolve({ data: user });
            }

            const name = displayName(user.name, PERSON_NAME_MAX_LENGTH);

            if (!hasVisibleText(name)) {
              throw new APIError("BAD_REQUEST", {
                message: "Enter a name with at least one visible character.",
              });
            }

            return await Promise.resolve({ data: { ...user, name } });
          },
        },
      },
    },
    disabledPaths: [...DISABLED_WORKSPACE_PATHS, ...DISABLED_OAUTH_PATHS],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      onPasswordReset: async ({ user }) => {
        await revokePersonConnectedApps(user.id);
      },
      onExistingUserSignUp: async ({ user }) => {
        await deliverEmail({
          label: "existing account",
          subject: "You already have a Dataembed account",
          text: `Someone, maybe you, tried to create a Dataembed account with this address, which already has one. Sign in, or reset your password:\n\n${APP_URL}/auth/password-reset\n\nIf it wasn't you, you can safely ignore this email.`,
          to: user.email,
        });
      },
      requireEmailVerification: verifyAddresses,
      revokeSessionsOnPasswordReset: true,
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
    emailVerification: sendsEmail
      ? {
          autoSignInAfterVerification: true,
          sendOnSignIn: true,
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
    onAPIError: { errorURL: "/auth/register" },
    plugins: [
      ...(oAuthProxyProductionUrl !== null && oAuthProxyProductionUrl !== ""
        ? ([oAuthProxy({ currentURL: APP_URL, productionURL: oAuthProxyProductionUrl })] as const)
        : ([] as const)),
      workspacePlugin,
      ...oauthPlugins(),
      nextCookies(),
    ],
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

export const getAuth = () => {
  made ??= createAuth();

  return made;
};
