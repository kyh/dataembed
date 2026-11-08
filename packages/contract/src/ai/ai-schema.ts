import { z } from "zod";

import type { Scope } from "../access";
import { scopeSchema } from "../access";

/** Where a workspace's agents are connected (API keys, connected apps), as messages name it. */
export const AI_SETTINGS_LOCATION = "Settings → AI & agents";

export interface ApiKey {
  createdAt: string;
  createdByName: string | null;
  expiresAt: string | null;
  id: string;
  lastUsedAt: string | null;
  name: string;
  /** Display prefix, e.g. `de_7f3a…`. The full token is shown once, at creation. */
  prefix: string;
  /** The key or connected app that created this key, when an agent made it ("Issued by"). */
  issuedByName: string | null;
  revokedAt: string | null;
  scopes: Scope[];
}

export const createApiKeyInput = z.object({
  expiresInDays: z.number().int().min(1).max(365).optional(),
  /** Shown on every write the key makes ("Claude Code updated Acme"). */
  name: z.string().trim().min(1).max(80).describe("Shown on every change the key makes"),
  scopes: z
    .array(scopeSchema)
    .min(1)
    .describe("What the key may do; never more than you (or this credential) may"),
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
