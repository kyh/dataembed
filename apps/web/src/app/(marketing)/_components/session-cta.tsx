"use client";

import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";

import { authClient } from "@/auth/auth-client";

interface CtaTarget {
  href: string;
  label: string;
}

interface SessionCtaProps {
  signedIn: CtaTarget;
  signedOut: CtaTarget;
  variant: "alternative" | "muted";
  /** Runs as the link navigates in this tab (the mobile menu closes itself with it). */
  onNavigate?: () => void;
}

/** A call to action that depends on the viewer's session: the one client island in a section. */
export const SessionCta = ({ signedIn, signedOut, variant, onNavigate }: SessionCtaProps) => {
  const { data: session } = authClient.useSession();
  const { href, label } = session ? signedIn : signedOut;
  return (
    <Link href={href} onNavigate={onNavigate} className={buttonVariants({ variant })}>
      {label}
    </Link>
  );
};
