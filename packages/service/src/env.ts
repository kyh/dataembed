import { z } from "zod";

const optionalText = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();

    return trimmed === "" ? undefined : trimmed;
  });

const commaList = (entryOf: (entry: string) => string = (entry) => entry) =>
  z
    .string()
    .optional()
    .transform((value) =>
      (value ?? "")
        .split(",")
        .map((entry) => entryOf(entry.trim()))
        .filter(Boolean),
    );

const flag = z.stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] }).default(false);

const trustedProxies = commaList().pipe(
  z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])),
);

const clientIpHeader = optionalText
  .transform((name) => name?.toLowerCase())
  .pipe(
    z
      .string()
      .regex(/^[\w-]+$/u, "AUTH_CLIENT_IP_HEADER must be one header name")
      .optional(),
  );

const origin = optionalText.pipe(
  z
    .url({ protocol: /^https?$/u })
    .transform((url) => new URL(url).origin)
    .optional(),
);

const emailSet = commaList((entry) => entry.toLowerCase())
  .pipe(z.array(z.email()))
  .transform<ReadonlySet<string>>((emails) => new Set(emails));

const postgresUrl = optionalText.pipe(z.url({ protocol: /^postgres(?:ql)?$/u }).optional());

const envSchema = z.object({
  AGENT_MOCK_MODEL: flag,
  AI_GATEWAY_API_KEY: optionalText,

  AUTH_CLIENT_IP_HEADER: clientIpHeader,
  AUTH_TRUSTED_PROXIES: trustedProxies,

  BETTER_AUTH_SECRET: z.string().optional(),
  BETTER_AUTH_URL: origin,

  CRON_SECRET: optionalText,

  DATA_ENCRYPTION_KEY: z.string().optional(),
  DATA_SOURCE_ALLOW_PRIVATE_HOSTS: flag,

  EMAIL_FROM: optionalText.transform((value) => value ?? "Dataembed <onboarding@resend.dev>"),

  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),

  OPERATOR_EMAILS: emailSet,

  RESEND_API_KEY: optionalText,

  SAMPLE_DATABASE_CA: optionalText,
  SAMPLE_DATABASE_URL: postgresUrl,
});

export const ENV_KEYS = envSchema.keyof().options;

export const parseEnv = (source: NodeJS.ProcessEnv) => envSchema.parse(source);

export const env = parseEnv(process.env);
