import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth-server";

import { loginPathFor } from "./protected-routes";

// The real gate. Each dashboard page calls it with its own literal path (a
// layout can't know the pathname); the (dashboard) layout renders defensively
// but does not redirect. `proxy.ts` redirects earlier, with a 307, when there
// is no session cookie at all — an optimistic check, never the gate.
export const requireUser = async (next: `/${string}`) => {
  const session = await getSession();
  if (!session?.user) {
    redirect(loginPathFor(next));
  }
  return session;
};
