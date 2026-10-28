"use client";

import Link from "next/link";
import { Button } from "@repo/ui/components/button";

import { authClient } from "@/auth/auth-client";

interface CtaTarget {
  href: string;
  label: string;
}

interface SessionCtaProps {
  signedIn: CtaTarget;
  signedOut: CtaTarget;
  variant: "alternative" | "muted";
  /** Runs on click, before the navigation (the mobile menu closes itself with it). */
  onClick?: () => void;
}

/** A call to action that depends on the viewer's session: the one client island in a section. */
export const SessionCta = ({ signedIn, signedOut, variant, onClick }: SessionCtaProps) => {
  const { data: session } = authClient.useSession();
  const { href, label } = session ? signedIn : signedOut;
  return (
    <Button variant={variant} render={<Link href={href} onClick={onClick} />} nativeButton={false}>
      {label}
    </Button>
  );
};
