"use client";

import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";
import { cn } from "cn";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { authClient } from "@/auth/auth-client";
import { WaitlistForm } from "@/components/waitlist/waitlist-form";

/**
 * The waitlist, or for someone signed in their workspace. The form and the link are both one
 * control high, so nothing moves when the session arrives after the page.
 */
export const WaitlistCta = ({ className }: { className?: string }) => {
  const { data: session } = authClient.useSession();
  return (
    <div className={cn("flex min-h-9 justify-center", className)}>
      {session ? (
        <Link href={APP_ENTRY_PATH} className={buttonVariants({ variant: "alternative" })}>
          Open your workspace
        </Link>
      ) : (
        <WaitlistForm variant="alternative" className="w-full text-left" />
      )}
    </div>
  );
};
