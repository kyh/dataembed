import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * Signing in (an emailed code, Claude or ChatGPT) and out, verifying an address by code, the session and
 * the person's own name (`updateUser`); and the OAuth steps a person takes when connecting an
 * app (`oauth2.continue`, `oauth2.consent`), which carry the page's signed authorization query.
 * Workspaces, their members and invitations change through oRPC (`workspaces.*`, `members.*`,
 * `invitations.*`), not better-auth's organization endpoints, which are disabled.
 *
 * Every call returns its data or throws, so a mutation's `onError` sees every failure. Read the
 * server's refusal with `authRefusalOf`, or with `answerOf` where a form shows it in the page.
 */
export const authClient = createAuthClient({
  fetchOptions: { throw: true },
  plugins: [emailOTPClient(), oauthProviderClient()],
});
