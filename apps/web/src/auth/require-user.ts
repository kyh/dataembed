import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth-server";

import { authPageHref } from "./next-path";

/** Where signing in leads back to: a page, or the step of an app's OAuth sign-in, never both. */
export type SignInReturn =
  | { next: `/${string}`; oauthQuery?: never }
  | { next?: never; oauthQuery: string };

// The real gate. Each protected page outside a workspace calls it with its own
// literal path (a layout can't know the pathname); a workspace's pages call
// `requireMember`, which builds on it. `proxy.ts` redirects earlier, with a 307,
// when there is no session cookie at all — an optimistic check, never the gate.
export const requireUser = async (back: SignInReturn) => {
  const session = await getSession();
  if (!session?.user) {
    redirect(authPageHref("/auth/login", back.next, back.oauthQuery));
  }
  return session;
};
