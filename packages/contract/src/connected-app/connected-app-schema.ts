import { z } from "zod";

import { scopeSchema } from "../access.ts";

export interface AppIdentity {
  name: string;
  verifiedDomain: string | null;
}

const connectedAppSchema = z.object({
  appName: z.string(),
  createdAt: z.string(),
  id: z.string(),
  lastUsedAt: z.string().nullable(),
  personEmail: z.string(),
  personName: z.string(),
  scope: scopeSchema.nullable(),
  verifiedDomain: z.string().nullable(),
  yours: z.boolean(),
});

export type ConnectedApp = z.infer<typeof connectedAppSchema>;

export const connectedAppsSchema = z.object({
  /** Newest first: the acting person's own grants, or (with the admin scope) everyone's. */
  apps: z.array(connectedAppSchema),
});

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
