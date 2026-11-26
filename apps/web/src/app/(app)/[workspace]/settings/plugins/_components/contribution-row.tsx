import { Icon } from "@repo/ui/components/icon";
import { hasContent } from "@repo/ui/lib/has-content";
import { cn } from "cn";
import type { ReactNode } from "react";

interface ContributionRowProps {
  badges: ReactNode;
  children?: ReactNode;
  description: string | null | undefined;
  icon: string;
  title: string;
}

/** One thing a plugin adds, as its page's "What it adds" lists it. */
export const ContributionRow = ({
  badges,
  children,
  description,
  icon,
  title,
}: ContributionRowProps) => (
  <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
    <Icon name={icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
    <div className={cn("flex min-w-0 flex-1 flex-col", hasContent(children) ? "gap-2" : "gap-1")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{title}</span>
        {badges}
      </div>
      {description !== undefined && description !== null && description !== "" ? (
        <p className="text-sm text-muted-foreground">{description}</p>
      ) : null}
      {children}
    </div>
  </li>
);
