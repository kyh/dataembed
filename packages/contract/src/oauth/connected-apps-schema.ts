import { z } from "zod";

import { scopeSchema } from "../access";

/** An app as people see it: its name, and the domain that vouches for it when one does. */
export interface AppIdentity {
  name: string;
  /** The host of its client id metadata document; null for an app that registered itself. */
  verifiedDomain: string | null;
}

/**
 * An app connected to the workspace over OAuth (an MCP client such as Claude, ChatGPT or Cursor):
 * one person's grant, which the app acts through with that person's role and the scope they
 * allowed.
 */
export const connectedAppSchema = z.object({
  /** The app's name, as it registered itself unless `verifiedDomain` vouches for it. */
  appName: z.string(),
  createdAt: z.string(),
  /** The grant: what `connectedApps.revoke` takes when two apps share a name. */
  id: z.string(),
  /** Whether the grant is the acting person's own. */
  isYours: z.boolean(),
  /** When the app last got an access token (each lasts an hour); null before its first. */
  lastUsedAt: z.string().nullable(),
  /** The person the app acts for. */
  personEmail: z.string(),
  personName: z.string(),
  /** Null when its stored scopes name no level (it can't act). */
  scope: scopeSchema.nullable(),
  /**
   * The domain whose client id metadata document identified the app; null for an app that
   * registered itself, whose name is only its own claim ("Unverified app").
   */
  verifiedDomain: z.string().nullable(),
});
export type ConnectedApp = z.infer<typeof connectedAppSchema>;

export const connectedAppsSchema = z.object({
  /** Newest first: the acting person's own grants, or (with the admin scope) everyone's. */
  apps: z.array(connectedAppSchema),
});
export type ConnectedApps = z.infer<typeof connectedAppsSchema>;

/** A connected app, as `connectedApps.revoke` names it. */
export const connectedAppRefInput = z.object({
  app: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe(
      "The app's name as connected_apps_list shows it (or its id, when two of the apps listed share a name)",
    ),
});
