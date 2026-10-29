"use client";

import { Suspense, useId } from "react";
import type { ReactNode, Ref } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftIcon,
  BotIcon,
  DatabaseIcon,
  LayersIcon,
  PlugIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import { cn } from "cn";

import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { isAtOrBelow } from "@/lib/paths";

/**
 * The settings pages, as the settings tabs and the sidebar list them: each at
 * `settingsHref(workspace, section)`.
 */
export const SETTINGS_SECTIONS = [
  { icon: SettingsIcon, label: "General", section: "workspace" },
  { icon: UsersIcon, label: "Members", section: "members" },
  { icon: DatabaseIcon, label: "Data sources", section: "data-sources" },
  { icon: LayersIcon, label: "Objects", section: "objects" },
  { icon: PlugIcon, label: "Plugins", section: "plugins" },
  { icon: BotIcon, label: "AI & agents", section: "ai" },
] as const;

const TabLink = ({
  active,
  children,
  href,
}: {
  active: boolean;
  children: ReactNode;
  href: string;
}) => (
  <Link
    href={href}
    aria-current={active ? "page" : undefined}
    className={cn(
      "flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-1 text-sm outline-none focus-visible:text-foreground [&_svg]:size-4",
      active
        ? "border-foreground font-medium text-foreground"
        : "border-transparent text-muted-foreground hover:text-foreground",
    )}
  >
    {children}
  </Link>
);

const Tabs = ({ pathname }: { pathname: string | null }) => {
  const workspace = useWorkspaceSlug();
  return (
    <nav aria-label="Settings" className="flex gap-5 overflow-x-auto border-b px-4 md:px-8">
      {SETTINGS_SECTIONS.map((section) => {
        const href = settingsHref(workspace, section.section);
        return (
          <TabLink
            key={section.section}
            href={href}
            active={pathname !== null && isAtOrBelow(pathname, href)}
          >
            <section.icon />
            {section.label}
          </TabLink>
        );
      })}
    </nav>
  );
};

const ActiveTabs = () => <Tabs pathname={usePathname()} />;

/** The settings sections as tabs; the active one streams in behind Suspense (it reads the URL). */
export const SettingsNav = () => (
  <Suspense fallback={<Tabs pathname={null} />}>
    <ActiveTabs />
  </Suspense>
);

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

/** A settings page body: a heading with optional actions, then the content. */
export const SettingsSection = ({
  actions,
  children,
  description,
  headingRef,
  title,
}: SettingsSectionProps) => (
  <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 md:px-8">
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
          // A long unbroken name (a workspace's) wraps instead of overflowing the page.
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

/** A titled card within a settings page (the AI model, a plugin's settings). */
export const SettingsPanel = ({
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
    <section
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
