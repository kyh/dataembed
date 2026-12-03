"use client";

import { Button, buttonVariants } from "@repo/ui/components/button";
import { Sheet, SheetClose, SheetContent, SheetTitle } from "@repo/ui/components/sheet";
import { Maximize2Icon, XIcon } from "lucide-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { use } from "react";
import type { ReactNode } from "react";

import { PageSurfaceContext } from "#/components/app/page-surface-context.ts";

const SHEET_CLASS =
  "absolute gap-0 bg-background p-0 shadow-overlay starting:opacity-0 data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-full data-[side=right]:sm:inset-y-0 data-[side=right]:sm:right-0 data-[side=right]:sm:h-full data-[side=right]:sm:max-w-2xl data-[side=right]:sm:rounded-none data-[side=right]:sm:border-0 data-[side=right]:sm:border-l data-[side=right]:starting:translate-x-[2.5rem]";

/**
 * The record sheet: over the page a record link was followed from (`@modal` intercepts the
 * record's route), and over the page only, as Yoji's: the sidebar, the tabs and what's beside the
 * page stay lit and in reach. Its scrim, Escape and Close go Back, so the browser's history is the
 * trail of records opened.
 */
export const RecordSheet = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  const surface = use(PageSurfaceContext);

  const close = () => {
    router.back();
  };

  return (
    <Sheet open modal="trap-focus" disablePointerDismissal onOpenChange={close}>
      <SheetContent
        side="right"
        container={surface}
        overlay={{ className: "absolute", onClick: close }}
        className={SHEET_CLASS}
        showCloseButton={false}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  );
};

/**
 * The sheet's bar: the object's crumb, then the page header's actions, Open page and close. Open
 * page loads the document, since a soft navigation to the record's URL is intercepted into the
 * sheet again.
 */
export const RecordSheetHeader = ({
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
  <div className="flex h-13 shrink-0 items-center gap-1 border-b ps-5 pe-2.5">
    <NextLink
      href={crumb.href}
      className="min-w-0 truncate text-(length:--ui-text) text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
    >
      {crumb.label}
    </NextLink>
    <SheetTitle className="sr-only">{title}</SheetTitle>
    <div className="ml-auto flex shrink-0 items-center gap-0.5">
      {actions}
      <a
        href={href}
        aria-label="Open page"
        title="Open page"
        className={buttonVariants({ size: "icon-sm", variant: "ghost" })}
      >
        <Maximize2Icon />
      </a>
      <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label="Close" />}>
        <XIcon />
      </SheetClose>
    </div>
  </div>
);
