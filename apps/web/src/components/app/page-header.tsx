import { hasContent } from "@repo/ui/lib/has-content";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { PageBesideToggle } from "./page-beside-toggle.tsx";
import { PageTab } from "./page-tab.tsx";

interface Crumb {
  href: string;
  label: ReactNode;
}

const NO_CRUMBS: Crumb[] = [];

interface PageHeaderProps {
  actions?: ReactNode;
  /** Links shown before the title, e.g. the object on a record page. */
  breadcrumbs?: Crumb[];
  /** Controls between the title and the actions, scrolled sideways when the row is too narrow. */
  children?: ReactNode;
  className?: string;
  icon?: ReactNode;
  /** The page's tab in the title bar; `section` names a section whose pages share one (Settings). */
  tab?: { section?: string; title: string };
  title: ReactNode;
}

/**
 * The row at the top of every app page's card: breadcrumbs, icon and title, controls, then actions. A page
 * that names its tab keeps it open in the title bar.
 */
export const PageHeader = ({
  actions,
  breadcrumbs = NO_CRUMBS,
  children,
  className,
  icon,
  tab,
  title,
}: PageHeaderProps) => (
  <header className={cn("flex h-13 shrink-0 items-center gap-2 border-b ps-5 pe-3", className)}>
    <div
      className={cn(
        "flex min-w-0 items-center gap-2 text-sm",
        hasContent(children) ? "max-w-[40%]" : "flex-1",
      )}
    >
      {breadcrumbs.map((crumb) => (
        <span key={crumb.href} className="flex min-w-0 shrink-0 items-center gap-1.5">
          <Link
            href={crumb.href}
            className="truncate text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
          >
            {crumb.label}
          </Link>
          <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
        </span>
      ))}
      {hasContent(icon) ? (
        <span className="flex shrink-0 items-center [&_svg]:size-4">{icon}</span>
      ) : null}
      <h1 className="truncate font-medium">{title}</h1>
    </div>
    {hasContent(children) ? (
      <div className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none]">
        {children}
      </div>
    ) : null}
    {hasContent(actions) ? (
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    ) : null}
    {tab ? <PageTab section={tab.section} title={tab.title} /> : null}
    <PageBesideToggle />
  </header>
);
