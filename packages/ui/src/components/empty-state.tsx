import { hasContent } from "@repo/ui/lib/has-content";
import { cn } from "cn";
import type { ReactNode } from "react";

/**
 * What a list, a table or a panel shows while it has nothing in it: an icon on a soft tile, a
 * title, a line on what will show up here, and a first step. Framed, or `bare` where it is the
 * page's only content.
 */
export const EmptyState = ({
  action,
  bare = false,
  icon,
  text,
  title,
}: {
  action?: ReactNode;
  bare?: boolean;
  icon?: ReactNode;
  text?: ReactNode;
  title?: ReactNode;
}) => (
  <div
    data-slot="empty-state"
    className={cn(
      "flex min-w-0 flex-col items-center px-6 text-center text-(length:--ui-text) leading-5",
      bare ? "py-10" : "py-6",
      !bare &&
        "rounded-(--pop-radius) bg-foreground/2 shadow-[inset_0_0_0_0.5px_var(--input)] dark:bg-foreground/3",
    )}
  >
    {hasContent(icon) ? (
      <span
        aria-hidden="true"
        className="mb-3 grid size-10.5 shrink-0 place-items-center rounded-[calc(var(--radius)*1.375)] bg-fill-hover text-muted-foreground [&_svg]:size-4.5"
      >
        {icon}
      </span>
    ) : null}
    {hasContent(title) ? <p className="max-w-full font-medium wrap-anywhere">{title}</p> : null}
    {hasContent(text) ? (
      <div className="mt-1 max-w-108 text-balance wrap-anywhere text-muted-foreground">{text}</div>
    ) : null}
    {hasContent(action) ? (
      <div className="mt-4.5 flex flex-wrap justify-center gap-2">{action}</div>
    ) : null}
  </div>
);
