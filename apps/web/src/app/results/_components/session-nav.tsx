"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { authClient } from "@/auth/auth-client";

/** Right side of the results chrome: websets link when signed in, sign-in otherwise. */
export const SessionNav = () => {
  const pathname = usePathname();
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return null;
  }

  if (session?.user) {
    return (
      <Link href="/websets" className="text-muted-foreground hover:text-foreground text-sm">
        Your websets
      </Link>
    );
  }

  return (
    <Link
      href={`/auth/login?next=${encodeURIComponent(pathname)}`}
      className="text-muted-foreground hover:text-foreground text-sm"
    >
      Sign in
    </Link>
  );
};
