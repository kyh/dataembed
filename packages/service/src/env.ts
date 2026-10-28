import { z } from "zod";

/**
 * The service package's server environment, parsed once at load. Every key is
 * optional or defaulted, so the app still boots with an empty `.env` — a
 * missing key disables its feature (GitHub OAuth, transactional email, a search
 * provider) rather than crashing boot. Parsing routes every read through one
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
 * A configured origin (`https://crm.example.com`): blank reads as unset, a bare host gets
 * `https://` (as Vercel's own `VERCEL_URL` does), and anything after the host (a trailing slash, a
 * path) is dropped, so the URLs built on it come out right. A value that still isn't an http(s)
 * URL reads as unset, with a warning, so the deployment's own URL is used — it never fails a build
 * or a boot.
 */
const origin = (key: string) =>
  z
    .string()
    .optional()
    .transform((value) => {
      const configured = value?.trim();
      if (!configured) {
        return;
      }
      const url = URL.parse(
        /^[a-z][\d+.a-z-]*:\/\//iu.test(configured) ? configured : `https://${configured}`,
      );
      if (url?.protocol !== "http:" && url?.protocol !== "https:") {
        console.warn(`[env] ignoring ${key}: ${JSON.stringify(configured)} is not an http(s) URL`);
        return;
      }
      return url.origin;
    });

const envSchema = z.object({
  // Default gateway model for new workspaces (copilot, enrichment, planning).
  AI_DEFAULT_MODEL: z.string().default("anthropic/claude-sonnet-5"),
  // The AI Gateway key for the deployment. Workspaces can bring their own Anthropic/OpenAI key
  // instead (ai_settings); without either, AI features report "not configured".
  AI_GATEWAY_API_KEY: z.string().optional(),

  // The client IP auth rate limits are keyed on. Behind a proxy, set one of these, or a client can
  // send its own X-Forwarded-For and dodge the limits (a directly exposed `next start` can't tell
  // its own from a client's). AUTH_CLIENT_IP_HEADER names a header the proxy overwrites with the
  // client's address (`x-real-ip`, `cf-connecting-ip`); AUTH_TRUSTED_PROXIES lists the proxies'
  // addresses or CIDR ranges, comma-separated, so X-Forwarded-For is read from the right up to
  // the first hop that isn't one of them. On Vercel, unset, the platform's headers are used.
  AUTH_CLIENT_IP_HEADER: clientIpHeader,
  AUTH_TRUSTED_PROXIES: trustedProxies,

  // better-auth's signing key; also the root for derived keys: copilot agent tokens
  // (deriveSecret("agent-token")), run-engine continuation tokens (deriveSecret("run-engine")),
  // and the data encryption key when DATA_ENCRYPTION_KEY is unset.
  BETTER_AUTH_SECRET: z.string().optional(),
  // The app's origin (better-auth's base URL). Unset, it's derived from the Vercel/localhost URL.
  BETTER_AUTH_URL: origin("BETTER_AUTH_URL"),

  // 32-byte base64 key for AES-256-GCM envelopes (data source passwords, plugin secrets, BYO model
  // keys). Unset, derived from BETTER_AUTH_SECRET — set it explicitly so rotating the auth secret
  // doesn't make stored credentials unreadable.
  DATA_ENCRYPTION_KEY: z.string().optional(),
  // Allow connecting data sources on private/loopback addresses (development only).
  DATA_SOURCE_ALLOW_PRIVATE_HOSTS: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),

  // Transactional email (Resend). Absent outside production, emails log to the
  // console instead. RESEND_API_KEY is the other half.
  EMAIL_FROM: z.string().default("Dataembed <onboarding@resend.dev>"),

  // eve. The app proxies /eve/* to the service, so the origin is only needed
  // for split deployments. The channel authenticates every request with an
  // agent token, so there is no shared secret.
  EVE_ORIGIN: origin("EVE_ORIGIN"),

  // "Continue with GitHub". Either half empty leaves the provider unregistered
  // and the button hidden.
  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),

  RESEND_API_KEY: z.string().optional(),
});

/** Parses an environment (`process.env`, or a test's) into the settings below. */
export const parseEnv = (source: NodeJS.ProcessEnv) => envSchema.parse(source);

export const env = parseEnv(process.env);
