import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth-server";

// Vercel can't map Next middleware when eve's services config is present, so
// there's no proxy to stamp the current pathname onto a header. Each dashboard
// page gates itself with its own literal path instead; the (dashboard) layout
// renders defensively but does not redirect.
export const requireUser = async (next: `/${string}`) => {
  const session = await getSession();
  if (!session?.user) {
    redirect(`/auth/login?next=${encodeURIComponent(next)}`);
  }
  return session;
};
