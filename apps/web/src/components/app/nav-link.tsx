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
  /** In a row that scrolls sideways: brings the link into view as it becomes the active one. */
  revealsActive?: boolean;
}

const reveal = (link: HTMLAnchorElement | null) => {
  link?.scrollIntoView({ block: "nearest", inline: "center" });
};

const navLinkClassName =
  "flex h-7 shrink-0 items-center gap-2 rounded-(--control-radius) px-1.5 text-(length:--ui-text) text-foreground transition-colors duration-90 outline-none touch:h-10 hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground aria-[current=page]:[&_svg]:text-foreground";

/** In the rail, a link or a button: the icon alone, the label kept for screen readers and named by a tooltip. */
export const railLinkClassName =
  "relative flex size-7 shrink-0 items-center justify-center rounded-(--control-radius) text-[0px] text-muted-foreground transition-[background-color,color,scale] duration-140 ease-enter outline-none hover:bg-fill-hover hover:text-foreground active:scale-94 focus-visible:ring-2 focus-visible:ring-ring/50 touch:size-10 [&_svg]:size-3.75 [&_svg]:shrink-0 aria-[current]:bg-fill-selected aria-[current]:text-foreground";

/** In the `tabs` frame's bar: the icon and the label, the page's tab raised like a card. */
export const tabLinkClassName =
  "flex h-8 items-center gap-1.5 rounded-(--control-radius) px-2.5 text-(length:--ui-text) font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-(--edge)";

const NavLinkAnchor = ({
  active,
  children,
  className,
  href,
  onNavigate,
  revealsActive = false,
}: Omit<NavLinkProps, "matchPrefix"> & { active: boolean }) => (
  <Link
    ref={active && revealsActive ? reveal : undefined}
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
