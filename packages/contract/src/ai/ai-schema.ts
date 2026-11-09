import { z } from "zod";

import { DEFAULT_KEY_SCOPE, scopeSchema } from "../access";

/** Where a workspace's agents are connected (API keys, connected apps), as messages name it. */
export const AI_SETTINGS_LOCATION = "Settings → AI & agents";

export const apiKeySchema = z.object({
  createdAt: z.string(),
  createdByName: z.string().nullable(),
  expiresAt: z.string().nullable(),
  id: z.string(),
  /** The key or connected app that created this key, when an agent made it ("Issued by"). */
  issuedByName: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  name: z.string(),
  /** Display prefix, e.g. `de_7f3a…`. The full token is shown once, at creation. */
  prefix: z.string(),
  revokedAt: z.string().nullable(),
  /** Null when its stored scope names no level (it can't act). */
  scope: scopeSchema.nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

/** A key just made: its token, shown this once. */
export const createdApiKeySchema = z.object({ apiKey: apiKeySchema, token: z.string() });
export type CreatedApiKey = z.infer<typeof createdApiKeySchema>;

export const createApiKeyInput = z.object({
  expiresInDays: z.number().int().min(1).max(365).optional(),
  /** Shown on every write the key makes ("Claude Code updated Acme"). */
  name: z.string().trim().min(1).max(80).describe("Shown on every change the key makes"),
  scope: scopeSchema
    .default(DEFAULT_KEY_SCOPE)
    .describe(
      "What the key may do: read, write (read and change records, objects, fields, views and layouts) or admin (owners and admins only); never more than you (or this credential) may",
    ),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInput>;

/** An API key of the workspace, as `apiKeys.revoke` names it. */
export const apiKeyRefInput = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The key's name (or its id, when two of the workspace's keys share a name)"),
});
