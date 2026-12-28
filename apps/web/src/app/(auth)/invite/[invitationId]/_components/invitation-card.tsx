import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { buttonVariants } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { hasContent } from "@repo/ui/lib/has-content";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The way out of the invitation page, to the workspace the person used last: a link styled as a
 * button, so it is announced as a link.
 */
export const HomeButton = () => (
  <Link href={APP_ENTRY_PATH} className={buttonVariants({ variant: "secondary" })}>
    Go to your workspace
  </Link>
);

/**
 * One state of the invitation page: what it is, what it means, and what to do next. Server-safe,
 * so the page renders the signed-out and unknown states itself.
 */
export const InvitationCard = ({
  actions,
  children,
  title,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  title: ReactNode;
}) => (
  <div className="flex flex-col gap-6">
    <div className="flex flex-col gap-2">
      <h1 className="text-2xl font-medium tracking-tight text-balance">{title}</h1>
      {hasContent(children) ? (
        <div className="flex flex-col gap-1 text-sm text-balance text-muted-foreground">
          {children}
        </div>
      ) : null}
    </div>
    {hasContent(actions) ? <div className="flex flex-col gap-2">{actions}</div> : null}
  </div>
);

/**
 * Holds the card's place, box for box, while the page reads the session: as a link opened signed
 * out shows it, two lines of title over its text (three lines on a phone, two from `sm`), and two
 * buttons. Each bar sets the type of the text it holds, so its `lh` lines are that text's.
 */
export const InvitationCardSkeleton = () => (
  <div className="flex flex-col gap-6">
    <div className="flex flex-col gap-2">
      <Skeleton className="h-[2lh] w-64 text-2xl" />
      <Skeleton className="h-[3lh] w-72 text-sm sm:h-[2lh]" />
    </div>
    <div className="flex flex-col gap-2">
      <Skeleton className="h-9" />
      <Skeleton className="h-9" />
    </div>
  </div>
);
