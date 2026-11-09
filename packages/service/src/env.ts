import { z } from "zod";

// Every key is optional or defaulted, so a missing one disables its feature instead of crashing
// boot; `.env.example` documents each. Platform vars (`NODE_ENV`, `PORT`, `VERCEL_*`) aren't app
// configuration, so they stay raw at their read sites.

const proxyEntry = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);

const trustedProxies = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  )
  .pipe(z.array(proxyEntry));

/** Blank reads as unset: it disables, never crashes. */
const clientIpHeader = z
  .string()
  .optional()
  .transform((value) => {
    const name = value?.trim().toLowerCase();
    return name === "" ? undefined : name;
  })
  .pipe(
    z
      .string()
      .regex(/^[\w-]+$/u, "AUTH_CLIENT_IP_HEADER must be one header name")
      .optional(),
  );

/** Anything after the host (a trailing slash, a path) is dropped, so URLs built on it come out right. */
const origin = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined)
  .pipe(
    z
      .url({ protocol: /^https?$/u })
      .transform((url) => new URL(url).origin)
      .optional(),
  );

const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const emailSet = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  )
  .pipe(z.array(z.email()))
  .transform((emails): ReadonlySet<string> => new Set(emails));

const postgresUrl = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined)
  .pipe(z.url({ protocol: /^postgres(?:ql)?$/u }).optional());

const envSchema = z.object({
  AGENT_MCP_ORIGIN: origin,
  AGENT_PLATFORM_FAKE: z
    .stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] })
    .default(false),

  ANTHROPIC_AGENT_ID: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_ENVIRONMENT_ID: z.string().optional(),
  ANTHROPIC_WEBHOOK_SIGNING_KEY: optionalText,

  // Behind a proxy, set one, or a client sends its own X-Forwarded-For and dodges the rate limits.
  AUTH_CLIENT_IP_HEADER: clientIpHeader,
  AUTH_TRUSTED_PROXIES: trustedProxies,

  BETTER_AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: origin,

  CRON_SECRET: optionalText,

  DATA_ENCRYPTION_KEY: z.string().optional(),
  DATA_SOURCE_ALLOW_PRIVATE_HOSTS: z
    .stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] })
    .default(false),

  EMAIL_FROM: z.string().default("Dataembed <onboarding@resend.dev>"),

  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),

  OPERATOR_EMAILS: emailSet,

  RESEND_API_KEY: z.string().optional(),

  SAMPLE_DATABASE_CA: optionalText,
  SAMPLE_DATABASE_URL: postgresUrl,
});

export const ENV_KEYS = envSchema.keyof().options;

export const parseEnv = (source: NodeJS.ProcessEnv) => envSchema.parse(source);

export const env = parseEnv(process.env);
