"use client";

import { Suspense } from "react";
import type { ReactNode, Ref } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BotIcon, DatabaseIcon, LayersIcon, PlugIcon, SettingsIcon, UsersIcon } from "lucide-react";
import { cn } from "cn";

export const SETTINGS_SECTIONS = [
  { href: "/settings/workspace", icon: SettingsIcon, label: "General" },
  { href: "/settings/members", icon: UsersIcon, label: "Members" },
  { href: "/settings/data-sources", icon: DatabaseIcon, label: "Data sources" },
  { href: "/settings/objects", icon: LayersIcon, label: "Objects" },
  { href: "/settings/plugins", icon: PlugIcon, label: "Plugins" },
  { href: "/settings/ai", icon: BotIcon, label: "AI & agents" },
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

const Tabs = ({ pathname }: { pathname: string | null }) => (
  <nav aria-label="Settings" className="flex gap-5 overflow-x-auto border-b px-4 md:px-8">
    {SETTINGS_SECTIONS.map((section) => (
      <TabLink
        key={section.href}
        href={section.href}
        active={
          pathname !== null &&
          (pathname === section.href || pathname.startsWith(`${section.href}/`))
        }
      >
        <section.icon />
        {section.label}
      </TabLink>
    ))}
  </nav>
);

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
