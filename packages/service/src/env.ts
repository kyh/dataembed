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

/**
 * A numeric cap. `.catch` keeps a typo'd value from taking the server down:
 * anything non-positive or unparseable falls back, matching how these were read
 * before. The parsed value is a positive integer, so callers can't be handed
 * `NaN` or a negative cap.
 */
// oxlint-disable-next-line promise/prefer-await-to-then -- zod's .catch, not a promise
const cap = (fallback: number) => z.coerce.number().int().positive().catch(fallback);

const envSchema = z.object({
  // Secret behind the hashed-IP anonymous rate limit; also better-auth's own
  // signing key. Unset, anonymous session creation refuses to run.
  BETTER_AUTH_SECRET: z.string().optional(),
  // Explicit auth origin. Unset, it's derived from the Vercel/localhost URL.
  BETTER_AUTH_URL: z.string().optional(),

  // Transactional email (Resend). Absent outside production, emails log to the
  // console instead. RESEND_API_KEY is the other half.
  EMAIL_FROM: z.string().default("Dataembed <onboarding@resend.dev>"),

  // eve. The app proxies /eve/* to the service, so the origin is only needed
  // for split deployments; the secret only for self-hosted server→eve auth.
  EVE_CHANNEL_SECRET: z.string().optional(),
  EVE_ORIGIN: z.string().optional(),

  // Search providers (EXA, FIRECRAWL, PARALLEL). Each key that is set joins the
  // fusion; none are required.
  EXA_API_KEY: z.string().optional(),
  FIRECRAWL_API_KEY: z.string().optional(),

  // "Continue with GitHub". Either half empty leaves the provider unregistered
  // and the button hidden.
  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),

  PARALLEL_API_KEY: z.string().optional(),

  RESEND_API_KEY: z.string().optional(),

  // Per-run caps, lower for anonymous callers.
  SEARCH_ANON_MAX_QUERIES: cap(3),
  SEARCH_ANON_MAX_RESULTS: cap(10),
  SEARCH_ANON_SESSIONS_PER_HOUR: cap(3),
  SEARCH_MAX_QUERIES: cap(6),
  SEARCH_MAX_RESULTS: cap(25),

  // Gateway model ids for the pipeline. `SEARCH_AGENT_MODEL` is deliberately
  // not here: it is read in `defineAgent()`'s config object
  // (apps/web/agent/agent.ts), which eve evaluates when it builds the bundle,
  // and that module is kept free of workspace imports so agent discovery never
  // depends on this package parsing. The tools inside the bundle *do* import
  // @repo/service, so folding it in later is a mechanical change, not a blocked one.
  SEARCH_QUERY_MODEL: z.string().default("perplexity/sonar"),
  SEARCH_VERIFICATION_MODEL: z.string().default("openai/gpt-5.4-mini"),
});

export const env = envSchema.parse(process.env);
