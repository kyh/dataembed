import { z } from "zod";

import { authClient } from "@/auth/auth-client";

/** An app as the OAuth pages show it (the service's `AppIdentity`). */
export interface ConnectingApp {
  name: string;
  /** The domain that vouches for it; null for an app that registered itself. */
  verifiedDomain: string | null;
}

/** A refused OAuth step, as better-auth's client hands it over (its body's fields included). */
interface OAuthStepError {
  message?: string | undefined;
}

/** The provider's own description of a refusal, in the body of its answer. */
const describedSchema = z.object({ error_description: z.string().min(1) });

/** What a refused OAuth step says: the provider's description of it, or its message. */
export const oauthErrorMessage = (error: OAuthStepError) =>
  describedSchema.safeParse(error).data?.error_description ??
  (error.message || "That didn't work. Start again from the app you're connecting.");

/**
 * Turns the connection down: the app hears `access_denied`. better-auth's client follows the
 * answer back to the app; the error, if any, is returned for the page to show.
 */
export const denyConnection = async () => {
  const { error } = await authClient.oauth2.consent({ accept: false });
  return error ? oauthErrorMessage(error) : null;
};
