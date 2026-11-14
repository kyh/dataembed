"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { MenuIcon, XIcon } from "lucide-react";
import { Logo } from "@repo/ui/components/logo";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { siteConfig } from "@/lib/site-config";

import { SessionCta } from "./session-cta";
import { Wrapper } from "./wrapper";

const HEADER_LINKS = [
  { href: "/#features", title: "Features" },
  { href: "/#how-it-works", title: "How it works" },
  { href: "/#agents", title: "Agents" },
  { href: "/docs", title: "Docs" },
];

const APP_CTA = {
  signedIn: { href: APP_ENTRY_PATH, label: "Open your workspace" },
  signedOut: { href: "/auth/login", label: "Sign in" },
};

/**
 * A bar fixed to the top: its links inline from `lg` up; below it, a menu button opens them in a
 * card under the bar. A link closes it too: client navigation keeps the header mounted.
 */
export const Header = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const closeMenu = () => setMenuOpen(false);

  return (
    <header ref={headerRef} className="fixed inset-x-0 top-0 z-50">
      <Wrapper className="pt-3">
        <div
          ref={barRef}
          className="bg-muted flex h-12 items-center justify-between gap-8 rounded-xl pr-2 pl-4"
        >
          <Link href="/" className="text-foreground flex items-center gap-2">
            <Logo aria-hidden="true" className="size-5" />
            <span className="text-lg leading-none font-medium tracking-tight">
              {siteConfig.name}
            </span>
          </Link>
          <nav aria-label="Main" className="mr-auto hidden items-center gap-1 lg:flex">
            {HEADER_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-muted-foreground hover:text-foreground flex h-8 items-center rounded-md px-3 text-sm duration-200"
              >
                {link.title}
              </Link>
            ))}
          </nav>
          <SessionCta size="xs" className="hidden lg:inline-flex" {...APP_CTA} />
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger
              aria-label="Menu"
              className="text-foreground flex size-8 items-center justify-center rounded-md lg:hidden"
            >
              {menuOpen ? <XIcon className="size-5" /> : <MenuIcon className="size-5" />}
            </PopoverTrigger>
            <PopoverContent
              anchor={barRef}
              container={headerRef}
              sideOffset={8}
              className="bg-card shadow-foreground/5 w-(--anchor-width) gap-10 rounded-xl p-6 shadow-xl ring-0 lg:hidden"
            >
              <nav aria-label="Main" className="flex flex-col items-start gap-2">
                {HEADER_LINKS.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onNavigate={closeMenu}
                    className="text-foreground hover:text-muted-foreground text-lg tracking-tight duration-200"
                  >
                    {link.title}
                  </Link>
                ))}
              </nav>
              <SessionCta {...APP_CTA} onNavigate={closeMenu} />
            </PopoverContent>
          </Popover>
        </div>
      </Wrapper>
    </header>
  );
};
