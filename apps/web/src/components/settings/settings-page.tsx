"use client";

import { Skeleton } from "@repo/ui/components/skeleton";
import { hasContent } from "@repo/ui/lib/has-content";
import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import type { ReactNode, Ref } from "react";

interface SettingsPageProps {
  actions?: ReactNode;
  children: ReactNode;
  description?: ReactNode;
  /**
   * Makes the heading focusable from script, for a page whose controls can disappear under the
   * person (focus goes to the heading rather than being dropped).
   */
  headingRef?: Ref<HTMLHeadingElement>;
  title: ReactNode;
}

const PAGE_CLASS_NAME = "mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-8";

const SettingsHeading = ({
  description,
  headingRef,
  id,
  title,
}: Pick<SettingsPageProps, "description" | "headingRef" | "title"> & { id?: string }) => (
  <div className="min-w-0">
    <h2
      id={id}
      ref={headingRef}
      tabIndex={headingRef === undefined ? undefined : -1}
      className="text-2xl font-medium tracking-tight outline-none"
    >
      {title}
    </h2>
    {hasContent(description) ? (
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {description}
      </p>
    ) : null}
  </div>
);

/** A settings page body: a heading with optional actions, then the content. */
export const SettingsPage = ({
  actions,
  children,
  description,
  headingRef,
  title,
}: SettingsPageProps) => (
  <div className={PAGE_CLASS_NAME}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <SettingsHeading description={description} headingRef={headingRef} title={title} />
      {hasContent(actions) ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
    {children}
  </div>
);

/**
 * A further part of a settings page, titled at the page heading's level: for a page that lists
 * more than one kind of thing (the plugins page's workspace and core plugins).
 */
export const SettingsGroup = ({
  children,
  description,
  title,
}: {
  children: ReactNode;
  description?: ReactNode;
  title: string;
}) => {
  const titleId = useId();

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-6 pt-6">
      <SettingsHeading description={description} id={titleId} title={title} />
      {children}
    </section>
  );
};

const SKELETON_ROWS = 3;

/** A settings page while it loads, laid out as SettingsPage: a heading, then a list's rows. */
export const SettingsPageSkeleton = () => (
  <div className={PAGE_CLASS_NAME}>
    <div>
      <Skeleton className="h-8 w-40" />
      <Skeleton className="mt-1 h-5 w-full max-w-md" />
    </div>
    <ul className="divide-y divide-background rounded-xl bg-muted">
      {Array.from({ length: SKELETON_ROWS }, (_, row) => (
        <li key={row} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-9 shrink-0" />
          <Skeleton className="h-4 w-48" />
        </li>
      ))}
    </ul>
  </div>
);

/** A titled card within a settings page (the AI model, a plugin's settings). */
export const SettingsCard = ({
  children,
  description,
  id,
  title,
}: {
  children: ReactNode;
  description?: ReactNode;
  /** What a link's `#fragment` scrolls to, as a notification's does. */
  id?: string;
  title: string;
}) => {
  const titleId = useId();

  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="flex flex-col gap-5 rounded-xl bg-card p-4 md:p-6"
    >
      <div>
        <h3 id={titleId} className="text-base font-medium">
          {title}
        </h3>
        {hasContent(description) ? (
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
};

/** The arrow before a detail page's title, back to the list it came from. */
export const SettingsBackLink = ({ href, label }: { href: string; label: string }) => (
  <Link
    href={href}
    aria-label={label}
    className="rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
  >
    <ArrowLeftIcon className="size-4" />
  </Link>
);
