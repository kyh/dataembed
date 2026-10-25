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

const envSchema = z.object({
  // Default gateway model for new workspaces (copilot, enrichment, planning).
  AI_DEFAULT_MODEL: z.string().default("anthropic/claude-sonnet-5"),
  // The AI Gateway key for the deployment. Workspaces can bring their own Anthropic/OpenAI key
  // instead (ai_settings); without either, AI features report "not configured".
  AI_GATEWAY_API_KEY: z.string().optional(),

  // better-auth's signing key; also the root for derived keys: copilot agent tokens
  // (deriveSecret("agent-token")), run-engine continuation tokens (deriveSecret("run-engine")),
  // and the data encryption key when DATA_ENCRYPTION_KEY is unset.
  BETTER_AUTH_SECRET: z.string().optional(),
  // Explicit auth origin. Unset, it's derived from the Vercel/localhost URL.
  BETTER_AUTH_URL: z.string().optional(),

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
  EVE_ORIGIN: z.string().optional(),

  // "Continue with GitHub". Either half empty leaves the provider unregistered
  // and the button hidden.
  GITHUB_CLIENT_ID: z.string().default(""),
  GITHUB_CLIENT_SECRET: z.string().default(""),

  RESEND_API_KEY: z.string().optional(),
});

export const env = envSchema.parse(process.env);
