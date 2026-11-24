import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

interface Crumb {
  href: string;
  label: ReactNode;
}

const NO_CRUMBS: Crumb[] = [];

interface PageHeaderProps {
  actions?: ReactNode;
  /** Links shown before the title, e.g. the object on a record page. */
  breadcrumbs?: Crumb[];
  className?: string;
  icon?: ReactNode;
  title: ReactNode;
}

/** The row at the top of every app page's card: breadcrumbs, icon and title, then actions. */
export const PageHeader = ({
  actions,
  breadcrumbs = NO_CRUMBS,
  className,
  icon,
  title,
}: PageHeaderProps) => (
  <header className={cn("flex h-12 shrink-0 items-center gap-2 border-b px-4", className)}>
    <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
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
      {icon ? <span className="flex shrink-0 items-center [&_svg]:size-4">{icon}</span> : null}
      <h1 className="truncate font-medium">{title}</h1>
    </div>
    {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
  </header>
);
