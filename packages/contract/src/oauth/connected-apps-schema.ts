import { z } from "zod";

import { scopeSchema } from "../access";

export interface AppIdentity {
  name: string;
  verifiedDomain: string | null;
}

export const connectedAppSchema = z.object({
  appName: z.string(),
  createdAt: z.string(),
  id: z.string(),
  isYours: z.boolean(),
  lastUsedAt: z.string().nullable(),
  personEmail: z.string(),
  personName: z.string(),
  /** Null when its stored scopes name no level: it can't act. */
  scope: scopeSchema.nullable(),
  /** Null for an app that registered itself: its name is only its own claim ("Unverified app"). */
  verifiedDomain: z.string().nullable(),
});
export type ConnectedApp = z.infer<typeof connectedAppSchema>;

export const connectedAppsSchema = z.object({
  /** Newest first: the acting person's own grants, or (with the admin scope) everyone's. */
  apps: z.array(connectedAppSchema),
});
export type ConnectedApps = z.infer<typeof connectedAppsSchema>;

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
