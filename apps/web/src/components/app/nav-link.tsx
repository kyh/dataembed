"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { isAtOrBelow } from "#/lib/paths.ts";

interface NavLinkProps {
  children: ReactNode;
  /** Replaces the sidebar's look; the active link has `aria-current="page"`. */
  className?: string;
  /**
   * `true`: also active on pages below `href` (`/acme-k3x9q0/objects/deals/42` for its deals); a
   * path: active at or below that path instead, for a link that leads somewhere inside it.
   */
  matchPrefix?: boolean | string;
  href: string;
  /** Runs as the link navigates in this tab (not for one opened in a new tab). */
  onNavigate?: () => void;
}

/** A sidebar's row, as Yoji's: muted until hovered, washed and inked on its page. */
export const navLinkClassName =
  "flex h-7.5 shrink-0 items-center gap-2.5 rounded-md px-2 touch:h-10 text-(length:--ui-text) font-medium text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-subtle-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground aria-[current=page]:[&_svg]:text-foreground";

/** In the rail: the icon alone, the label kept for screen readers and named by a tooltip. */
export const railLinkClassName =
  "relative flex size-9 items-center justify-center rounded-lg text-[0px] text-subtle-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-[18px] [&_svg]:shrink-0 aria-[current=page]:bg-fill-selected aria-[current=page]:text-foreground";

/** In the `tabs` frame's bar: the icon and the label, the page's tab raised like a card. */
export const tabLinkClassName =
  "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-(length:--ui-text) text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-xs";

const NavLinkAnchor = ({
  active,
  children,
  className,
  href,
  onNavigate,
}: Omit<NavLinkProps, "matchPrefix"> & { active: boolean }) => (
  <Link
    href={href}
    onNavigate={onNavigate}
    aria-current={active ? "page" : undefined}
    className={className ?? navLinkClassName}
  >
    {children}
  </Link>
);

const prefixOf = ({ href, matchPrefix }: Pick<NavLinkProps, "href" | "matchPrefix">) => {
  if (matchPrefix === true) {
    return href;
  }

  if (matchPrefix === false || matchPrefix === undefined) {
    return null;
  }

  return matchPrefix;
};

const ActiveNavLink = ({ matchPrefix, ...props }: NavLinkProps) => {
  const pathname = usePathname();
  const prefix = prefixOf({ href: props.href, matchPrefix });
  const active = prefix === null ? pathname === props.href : isAtOrBelow(pathname, prefix);

  return <NavLinkAnchor active={active} {...props} />;
};

/**
 * A navigation link that highlights itself on its page. The pathname is request data, so the
 * highlighted version streams in behind Suspense; the shell prerenders the plain link.
 */
export const NavLink = (props: NavLinkProps) => (
  <Suspense fallback={<NavLinkAnchor active={false} {...props} />}>
    <ActiveNavLink {...props} />
  </Suspense>
);
