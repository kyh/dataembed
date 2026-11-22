"use client";

import { useId } from "react";
import type { ReactNode, Ref } from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { Icon } from "@repo/ui/components/icon";
import { Skeleton } from "@repo/ui/components/skeleton";

import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink } from "@/components/app/nav-link";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

const TAB_CLASS_NAME =
  "flex h-10 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground [&_svg]:size-4 aria-[current=page]:border-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

/** The settings sections as tabs. */
export const SettingsNav = () => {
  const workspace = useWorkspaceSlug();

  return (
    <nav aria-label="Settings" className="flex gap-5 overflow-x-auto border-b px-4 md:px-8">
      {SETTINGS_SECTIONS.map((section) => (
        <NavLink
          key={section.section}
          matchPrefix
          href={settingsHref(workspace, section.section)}
          className={TAB_CLASS_NAME}
        >
          <Icon name={section.icon} />
          {section.label}
        </NavLink>
      ))}
    </nav>
  );
};

interface SettingsSectionProps {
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

const SECTION_CLASS_NAME = "mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-8";

/** A settings page body: a heading with optional actions, then the content. */
export const SettingsSection = ({
  actions,
  children,
  description,
  headingRef,
  title,
}: SettingsSectionProps) => (
  <div className={SECTION_CLASS_NAME}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2
          ref={headingRef}
          tabIndex={headingRef === undefined ? undefined : -1}
          className="text-lg font-semibold tracking-tight outline-none"
        >
          {title}
        </h2>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
    {children}
  </div>
);

const SKELETON_ROWS = 3;

/** A settings page while it loads, in SettingsSection's frame: a heading, then a list's rows. */
export const SettingsSectionSkeleton = () => (
  <div className={SECTION_CLASS_NAME}>
    <div>
      <Skeleton className="h-7 w-40" />
      <Skeleton className="mt-1 h-5 w-full max-w-md" />
    </div>
    <ul className="divide-y rounded-lg border">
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
export const SettingsPanel = ({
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
      className="flex flex-col gap-5 rounded-lg border bg-card p-4 md:p-6"
    >
      <div>
        <h3 id={titleId} className="text-base font-semibold">
          {title}
        </h3>
        {description ? (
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
