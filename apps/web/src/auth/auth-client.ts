import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/react";

/**
 * Signing up, in and out, the session and the person's own name (`updateUser`); and the OAuth steps a person takes when connecting an
 * app (`oauth2.continue`, `oauth2.consent`), which carry the page's signed authorization query.
 * Workspaces, their members and invitations change through oRPC (`workspaces.*`, `members.*`,
 * `invitations.*`), not better-auth's organization endpoints, which are disabled.
 */
export const authClient = createAuthClient({ plugins: [oauthProviderClient()] });
