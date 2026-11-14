"use client";

import Link from "next/link";
import { cn } from "cn";

import { authClient } from "@/auth/auth-client";
import type { SiteButtonStyle } from "@/components/site/site-button";
import { siteButtonVariants } from "@/components/site/site-button";

interface CtaTarget {
  href: string;
  label: string;
}

type SessionCtaProps = {
  signedIn: CtaTarget;
  signedOut: CtaTarget;
  /** Runs as the link navigates in this tab (the mobile menu closes itself with it). */
  onNavigate?: () => void;
  className?: string;
} & SiteButtonStyle;

/** Both labels in one cell, the other one unseen: the button is as wide whichever it says. */
const Labels = ({ targets, shown }: { targets: readonly CtaTarget[]; shown: CtaTarget | null }) => (
  <span className="grid">
    {targets.map((target) => (
      <span
        key={target.label}
        className={cn("col-start-1 row-start-1", target !== shown && "invisible")}
      >
        {target.label}
      </span>
    ))}
  </span>
);

/**
 * A call to action that depends on the viewer's session: the one client island in a section.
 * Until the session is known (always, on the server) it is the button's empty box, so a signed-in
 * visitor never sees the signed-out link first.
 */
export const SessionCta = ({
  signedIn,
  signedOut,
  onNavigate,
  className,
  size,
  variant,
}: SessionCtaProps) => {
  const { data: session, isPending } = authClient.useSession();
  const targets = [signedIn, signedOut];
  if (isPending) {
    return (
      <span
        aria-hidden
        className={siteButtonVariants({
          className: cn("pointer-events-none animate-pulse", className),
          size,
          variant,
        })}
      >
        <Labels targets={targets} shown={null} />
      </span>
    );
  }
  const target = session ? signedIn : signedOut;
  return (
    <Link
      href={target.href}
      onNavigate={onNavigate}
      className={siteButtonVariants({ className, size, variant })}
    >
      <Labels targets={targets} shown={target} />
    </Link>
  );
};
