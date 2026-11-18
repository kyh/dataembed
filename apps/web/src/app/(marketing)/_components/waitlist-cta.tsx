"use client";

import Link from "next/link";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { authClient } from "@/auth/auth-client";
import { siteButtonVariants } from "@/components/site/site-button";
import { WaitlistForm } from "@/components/waitlist/waitlist-form";

/**
 * The waitlist, or for someone signed in their workspace; until the session is known (always, on
 * the server), neither, so a signed-in visitor never sees the form first. All three are one
 * control high, so nothing moves when the session arrives after the page.
 */
export const WaitlistCta = ({ className }: { className?: string }) => {
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return <Skeleton className={cn("min-h-9 rounded-lg", className)} />;
  }

  return (
    <div className={cn("flex min-h-9", className)}>
      {session ? (
        <Link href={APP_ENTRY_PATH} className={siteButtonVariants()}>
          Open your workspace
        </Link>
      ) : (
        <WaitlistForm className="w-full" />
      )}
    </div>
  );
};
