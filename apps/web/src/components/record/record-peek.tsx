"use client";

import type { ReactNode } from "react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { Maximize2Icon } from "lucide-react";
import { buttonVariants } from "@repo/ui/components/button";
import { Sheet, SheetContent, SheetTitle } from "@repo/ui/components/sheet";

// It mounts open, which Base UI doesn't animate: `starting:` slides it in as it's added.
const SHEET_CLASS =
  "gap-0 p-0 starting:opacity-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl data-[side=right]:starting:translate-x-[2.5rem]";

/**
 * The record peek: a sheet over the page a record link was followed from (`@peek` intercepts the
 * record's route). Closing it goes Back, so the browser's history is the trail of records peeked.
 */
export const RecordPeekSheet = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  return (
    <Sheet open onOpenChange={() => router.back()}>
      <SheetContent side="right" className={SHEET_CLASS}>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  );
};

/**
 * The peek's bar, clear of the sheet's close button: the page header's crumb and actions. Open
 * page loads the document, since a soft navigation to the record's URL is intercepted into the
 * peek again.
 */
export const RecordPeekBar = ({
  actions,
  crumb,
  href,
  title,
}: {
  actions: ReactNode;
  crumb: { href: string; label: ReactNode };
  href: string;
  title: string;
}) => (
  <div className="flex shrink-0 items-center gap-1 pt-4 pr-14 pl-4">
    <NextLink
      href={crumb.href}
      className="min-w-0 truncate text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
    >
      {crumb.label}
    </NextLink>
    <SheetTitle className="sr-only">{title}</SheetTitle>
    <div className="ml-auto flex shrink-0 items-center gap-1">
      {actions}
      <a href={href} className={buttonVariants({ size: "sm", variant: "outline" })}>
        <Maximize2Icon />
        Open page
      </a>
    </div>
  </div>
);
