import { z } from "zod";

/**
 * The service package's server environment, parsed once at load. Every key is
 * optional or defaulted, so the app still boots with an empty `.env` — a
 * missing key disables its feature (GitHub OAuth, transactional email, AI) rather
 * than crashing boot. Parsing routes every read through one
 * typed boundary instead of scattering `process.env.X ?? "…"` across the
 * package.
 *
 * Platform-provided runtime vars (`NODE_ENV`, `PORT`, `VERCEL_*`) are
 * deliberately absent — they aren't app configuration, so they stay raw at
 * their read sites.
 */

/** One trusted proxy: an IPv4 or IPv6 address, or a CIDR range of either. */
const proxyEntry = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);

/** A comma-separated list of proxy addresses and ranges; empty when unset. */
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

/** One header name, lowercased; empty or blank reads as unset (it disables, never crashes). */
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

/**
 * A configured origin (`https://crm.example.com`): blank reads as unset, and anything after the
 * host (a trailing slash, a path) is dropped, so the URLs built on it come out right.
 */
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

/** A secret or id: blank reads as unset. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

/** A comma-separated list of emails, lower-cased (as emails compare); empty when unset. */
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

/** A Postgres URL (`postgresql://user:password@host:port/db?sslmode=…`); blank reads as unset. */
const postgresUrl = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined)
  .pipe(z.url({ protocol: /^postgres(?:ql)?$/u }).optional());

const envSchema = z.object({
  // The origin agent sessions reach our MCP server at (`<origin>/api/mcp`): a tunnel in
  // development, where Anthropic can't reach localhost. Unset, the app's own origin.
  AGENT_MCP_ORIGIN: origin,
  // `next dev` only: AI runs on an agent in memory that echoes what it's told, so the copilot's
  // threads run without Anthropic (the runtime checks). Any other NODE_ENV ignores it.
  AGENT_PLATFORM_FAKE: z
    .stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] })
    .default(false),

  // The deployment's Claude Managed Agents agent, which every AI feature runs on. Without all
  // three, AI features report "not available" (`agent/availability.ts`).
  ANTHROPIC_AGENT_ID: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_ENVIRONMENT_ID: z.string().optional(),
  // Verifies the agent session webhooks Anthropic sends. Unset, they are refused, and sessions
  // move on only through the agent cron.
  ANTHROPIC_WEBHOOK_SIGNING_KEY: optionalText,

  // The client IP auth rate limits are keyed on. Behind a proxy, set one of these, or a client can
  // send its own X-Forwarded-For and dodge the limits (a directly exposed `next start` can't tell
  // its own from a client's). AUTH_CLIENT_IP_HEADER names a header the proxy overwrites with the
  // client's address (`x-real-ip`, `cf-connecting-ip`); AUTH_TRUSTED_PROXIES lists the proxies'
  // addresses or CIDR ranges, comma-separated, so X-Forwarded-For is read from the right up to
  // the first hop that isn't one of them. On Vercel, unset, the platform's headers are used.
  AUTH_CLIENT_IP_HEADER: clientIpHeader,
  AUTH_TRUSTED_PROXIES: trustedProxies,

  // better-auth's signing key; also the root for derived keys (`deriveSecret`), the data
  // encryption key among them when DATA_ENCRYPTION_KEY is unset.
  BETTER_AUTH_SECRET: z.string().optional(),
  // The app's origin (better-auth's base URL). Unset, it's derived from the Vercel/localhost URL.
  BETTER_AUTH_URL: origin,

  // The bearer Vercel Cron sends (`Authorization: Bearer <CRON_SECRET>`). Unset, the cron routes
  // refuse every call.
  CRON_SECRET: optionalText,

  // 32-byte base64 key for AES-256-GCM envelopes (data source passwords, plugin secrets). Unset,
  // derived from BETTER_AUTH_SECRET — set it explicitly so rotating the auth secret
  // doesn't make stored credentials unreadable.
  DATA_ENCRYPTION_KEY: z.string().optional(),
  // Allow connecting data sources on private/loopback addresses (development only).
  DATA_SOURCE_ALLOW_PRIVATE_HOSTS: z
    .stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] })
    .default(false),

  // Transactional email (Resend). Absent outside production, emails log to the
  // console instead. RESEND_API_KEY is the other half.
  EMAIL_FROM: z.string().default("Dataembed <onboarding@resend.dev>"),

  // "Continue with GitHub". Either half empty leaves the provider unregistered
  // and the button hidden.
  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),

  // The operators: who may let people in from the waitlist (once their email is verified),
  // comma-separated. Sign-up is invite-only while any is set, and on Vercel while none is (no one
  // can approve, so only invitations get in); unset elsewhere (local), sign-up is open.
  OPERATOR_EMAILS: emailSet,

  RESEND_API_KEY: z.string().optional(),

  // The sample server: a Postgres, by its admin role's URL, where each workspace that takes the
  // sample (`dataSources.createSample`) gets a schema and a login role of its own. A database of
  // its own, never POSTGRES_URL's. Unset, there is no sample. SAMPLE_DATABASE_CA is its CA (PEM),
  // for verify-full; with neither it nor `sslmode` in the URL, it connects without TLS (a local
  // server).
  SAMPLE_DATABASE_CA: optionalText,
  SAMPLE_DATABASE_URL: postgresUrl,
});

export const ENV_KEYS = envSchema.keyof().options;

/** Parses an environment (`process.env`, or a test's) into the settings below. */
export const parseEnv = (source: NodeJS.ProcessEnv) => envSchema.parse(source);

export const env = parseEnv(process.env);
