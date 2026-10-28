import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { protectedBase } from "../base";
import type { ConnectedApps } from "./connected-apps-schema";
import { connectedAppRefInput, pickOAuthWorkspaceInput } from "./connected-apps-schema";

/**
 * Apps connected over OAuth (MCP clients). Listing and revoking grants is the one path: the OAuth
 * provider's own consent and client endpoints are disabled, so no grant changes outside these
 * procedures and the consent page.
 */
export const connectedAppsContract = {
  list: protectedBase
    .meta(
      openapi({
        description:
          "The apps connected to this workspace over OAuth (MCP clients such as Claude, ChatGPT or Cursor): each app, whether its identity was verified, the person it acts for, the scopes they allowed, when it was connected and when it last got a token. Members see their own; owners and admins see everyone's.",
        summary: "List connected apps",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "member",
        scope: "credentials:manage",
      }),
    )
    .input(z.object({}))
    .output(type<ConnectedApps>()),

  pickWorkspace: protectedBase
    .meta(
      openapi({
        description:
          "Picks which of the signed-in person's workspaces the OAuth authorization in progress connects the app to. The browser's workspace doesn't change.",
        summary: "Pick the workspace to connect",
      }),
      access({
        callers: "people",
        kind: "write",
        reason:
          "It is a step of approving an OAuth connection, which only the person does, in the browser.",
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(pickOAuthWorkspaceInput)
    .output(type<{ picked: true }>()),

  revoke: protectedBase
    .meta(
      openapi({
        description:
          "Disconnects an app, named by its name as connected_apps_list shows it: its tokens and the API keys it made stop working at once. Your own, or anyone's for an owner or admin. Disconnecting the app this call comes through ends it too.",
        summary: "Disconnect an app",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "credentials:manage",
      }),
    )
    .input(connectedAppRefInput)
    .output(type<{ revoked: true }>()),
};
