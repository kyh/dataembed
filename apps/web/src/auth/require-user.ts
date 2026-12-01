import { redirect } from "next/navigation";

import { getSession } from "#/auth/auth-server.ts";

import { authPageHref } from "./next-path.ts";

/** Where signing in leads back to: a page, or the step of an app's OAuth sign-in, never both. */
export type SignInReturn =
  | { next: `/${string}`; oauthQuery?: never }
  | { next?: never; oauthQuery: string };

export const requireUser = async (back: SignInReturn) => {
  const session = await getSession();

  if (!session?.user) {
    redirect(authPageHref("/auth/login", back.next, back.oauthQuery));
  }

  return session;
};
