import { z } from "zod";

import type { Scope } from "../access";
import { workspaceIdSchema } from "../workspace/workspace-schema";

/**
 * An app connected to the workspace over OAuth (an MCP client such as Claude, ChatGPT or Cursor):
 * one person's grant, which the app acts through with that person's role and the scopes they
 * allowed.
 */
/** An app as people see it: its name, and the domain that vouches for it when one does. */
export interface AppIdentity {
  name: string;
  /** The host of its client id metadata document; null for an app that registered itself. */
  verifiedDomain: string | null;
}

export interface ConnectedApp {
  /** The app's name, as it registered itself unless `verifiedDomain` vouches for it. */
  appName: string;
  createdAt: string;
  /** The grant: what `connectedApps.revoke` takes when two apps share a name. */
  id: string;
  /** Whether the grant is the acting person's own. */
  isYours: boolean;
  /** When the app last got an access token (each lasts an hour); null before its first. */
  lastUsedAt: string | null;
  /** The person the app acts for. */
  personEmail: string;
  personName: string;
  scopes: Scope[];
  /**
   * The domain whose client id metadata document identified the app; null for an app that
   * registered itself, whose name is only its own claim ("Unverified app").
   */
  verifiedDomain: string | null;
}

export interface ConnectedApps {
  /** Newest first: the acting person's own grants, or (owners and admins) everyone's. */
  apps: ConnectedApp[];
}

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

/** The workspace an OAuth authorization in progress connects the app to. */
export const pickOAuthWorkspaceInput = z.object({ workspace: workspaceIdSchema });
