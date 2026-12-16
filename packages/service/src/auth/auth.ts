import {
  displayName,
  emailLocalPart,
  hasVisibleText,
  PERSON_NAME_MAX_LENGTH,
} from "@repo/contract/workspace/display-name";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, formCsrfMiddleware, getIP } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, genericOAuth, oAuthProxy, organization } from "better-auth/plugins";
import { z } from "zod";

import { retireAgentSessions } from "../agent/retire.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { startBackground } from "../background.ts";
import { env } from "../env.ts";
import { createPersonalWorkspace } from "../workspace/workspaces.ts";
import { APP_URL, VERCEL_PRODUCTION_URL } from "./app-url.ts";
import { advancedDatabase, authDatabase, workspaceSchema } from "./auth-schema.ts";
import { claudeSignInOf, requireClaudeIssuer } from "./claude-sign-in.ts";
import { clientIpConfig, SPOOFABLE_CLIENT_IP_WARNING } from "./client-ip.ts";
import { DISABLED_OAUTH_PATHS, oauthPlugins } from "./oauth-provider-plugin.ts";
import { deliverEmail, EMAIL_MODE, emailModeWarning } from "./send-email.ts";
import { assertSignUpAllowed } from "./sign-up-gate.ts";

// WARNING: only proxy OAuth callbacks on Vercel deployments that know their production URL; never fall back to a foreign domain.
const oAuthProxyProductionUrl = env.VERCEL === undefined ? null : VERCEL_PRODUCTION_URL;

/** Off, the provider map stays undefined, so better-auth doesn't advertise GitHub at all. */
export const githubSignInEnabled = Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

const socialProviders = githubSignInEnabled
  ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } }
  : undefined;

const claudeSignIn = claudeSignInOf(env);

/** Off, the login page offers no Claude button and no Continue with Claude page. */
export const claudeSignInEnabled = claudeSignIn !== null;

const clientIp = clientIpConfig({
  header: env.AUTH_CLIENT_IP_HEADER,
  trustedProxies: env.AUTH_TRUSTED_PROXIES,
  vercel: env.VERCEL !== undefined,
});

if (clientIp.spoofable && env.NODE_ENV === "production") {
  console.warn(`[auth] ${SPOOFABLE_CLIENT_IP_WARNING}`);
}

const emailWarning = emailModeWarning(EMAIL_MODE);

if (emailWarning) {
  console.warn(`[auth] ${emailWarning}`);
}

if (env.VERCEL !== undefined && env.OPERATOR_EMAILS.size === 0) {
  console.warn(
    "[auth] OPERATOR_EMAILS is unset: sign-up is invite-only and nobody can let people in from the waitlist, so only invitations get in",
  );
}

const CODE_EMAILS = new Map([
  [
    "sign-in",
    (otp: string) => ({
      label: "sign-in code",
      subject: `${otp} is your Dataembed sign-in code`,
      text: `Your Dataembed sign-in code is ${otp}.\n\nIt expires in 5 minutes. If you didn't ask for it, you can safely ignore this email.`,
    }),
  ],
  [
    "email-verification",
    (otp: string) => ({
      label: "verification code",
      subject: `${otp} verifies your email for Dataembed`,
      text: `Your Dataembed verification code is ${otp}.\n\nIt expires in 5 minutes. If you didn't ask for it, you can safely ignore this email.`,
    }),
  ],
]);

const sendCode = async ({ email, otp, type }: { email: string; otp: string; type: string }) => {
  const message = CODE_EMAILS.get(type);

  if (message) {
    await deliverEmail({ ...message(otp), to: email });
  }
};

/** Off, a code is refused up front: nobody could read it, so nobody signs in by email. */
export const sendsEmail = EMAIL_MODE.kind !== "off";

const SEND_CODE_PATH = "/email-otp/send-verification-otp";

const sendCodeBodySchema = z.object({ email: z.string(), type: z.string() });

const SIGN_IN_CODE_PATH = "/sign-in/email-otp";

// WARNING: better-auth checks no origin on a code's sign-in and answers success when its sender throws.
const guardSignInCodes = createAuthMiddleware(async (ctx) => {
  await requireClaudeIssuer(ctx);

  if (ctx.path === SIGN_IN_CODE_PATH) {
    await formCsrfMiddleware(ctx);

    return;
  }

  if (ctx.path !== SEND_CODE_PATH) {
    return;
  }

  if (!sendsEmail) {
    throw APIError.from("SERVICE_UNAVAILABLE", {
      code: "EMAIL_DISABLED",
      message: "Sign-in by email is unavailable: this deployment sends no email.",
    });
  }

  const body = sendCodeBodySchema.safeParse(ctx.body);

  if (body.success && body.data.type === "sign-in") {
    const email = body.data.email.trim().toLowerCase();

    if ((await ctx.context.internalAdapter.findUserByEmail(email)) === null) {
      await assertSignUpAllowed(email);
    }
  }
});

export const clientAddressOf = (headers: Headers) =>
  getIP(headers, { advanced: { ipAddress: clientIp.ipAddress } });

/** The address a rate limit counts per: every request without one shares a single counter. */
export const rateLimitAddressOf = (headers: Headers) => clientAddressOf(headers) ?? "unknown";

const workspacePlugin = organization({ schema: workspaceSchema });

export const DISABLED_WORKSPACE_PATHS = Object.values(workspacePlugin.endpoints).map(
  (endpoint) => endpoint.path,
);

const createAuth = () =>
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
    hooks: { before: guardSignInCodes },
    onAPIError: { errorURL: "/auth/register" },
    plugins: [
      ...(oAuthProxyProductionUrl !== null && oAuthProxyProductionUrl !== ""
        ? ([oAuthProxy({ currentURL: APP_URL, productionURL: oAuthProxyProductionUrl })] as const)
        : ([] as const)),
      emailOTP({ sendVerificationOTP: sendCode }),
      workspacePlugin,
      ...oauthPlugins(),
      genericOAuth({ config: claudeSignIn === null ? [] : [claudeSignIn] }),
      nextCookies(),
    ],
    rateLimit: {
      customRules: {
        "/get-session": false,
        "/sign-in/*": { max: 10, window: 60 },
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
