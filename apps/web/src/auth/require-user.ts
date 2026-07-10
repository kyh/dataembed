import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@repo/api/auth/auth";

// Vercel can't map Next middleware when eve's services config is present, so
// there's no proxy to stamp the current pathname onto a header. Each dashboard
// page gates itself with its own literal path instead; the (dashboard) layout
// renders defensively but does not redirect.
export const requireUser = async (next: `/${string}`) => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    redirect(`/auth/login?next=${encodeURIComponent(next)}`);
  }
  return session;
};
