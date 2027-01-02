import { hasContent } from "@repo/ui/lib/has-content";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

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
  /**
   * The page's tab in the tab strip, with its glyph; `section` names a section whose pages share
   * one (Settings), `path` the page's own path under the workspace when another route shows over it (a record's sheet).
   */
  tab?: { icon?: string; path?: `/${string}`; section?: string; title: string };
  title: ReactNode;
}

/**
 * The row at the top of every app page's card, as Yoji's view header: breadcrumbs, icon and title,
 * the page's controls beside the title (under it on a phone), then actions. A page that names its
 * tab keeps it open in the tab strip.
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
  <header
    className={cn(
      "flex h-13 shrink-0 items-center gap-x-2 border-b ps-6 pe-3.5 max-md:ps-4 max-md:pe-2.5",
      hasContent(children) && "max-md:h-auto max-md:min-h-13 max-md:flex-wrap",
      className,
    )}
  >
    <div
      className={cn(
        "flex min-w-0 items-center gap-2 text-title max-md:h-13 max-md:flex-1",
        hasContent(children) ? "md:max-w-2/5 md:pe-2" : "flex-1",
      )}
    >
      {breadcrumbs.map((crumb) => (
        <span key={crumb.href} className="flex min-w-0 shrink-0 items-center gap-1.5">
          <Link
            href={crumb.href}
            className="truncate font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
          >
            {crumb.label}
          </Link>
          <ChevronRightIcon className="size-3.5 text-subtle-foreground shrink-0" aria-hidden />
        </span>
      ))}
      {hasContent(icon) ? (
        <span className="flex shrink-0 items-center text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      ) : null}
      <h1 className="truncate font-medium">{title}</h1>
    </div>
    {hasContent(children) ? (
      <div className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] max-md:order-last max-md:-mt-1 max-md:basis-full max-md:pt-1 max-md:pb-2 md:-mx-1 md:p-1">
        {children}
      </div>
    ) : null}
    {hasContent(actions) ? (
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    ) : null}
    {tab ? (
      <PageTab icon={tab.icon} path={tab.path} section={tab.section} title={tab.title} />
    ) : null}
  </header>
);
