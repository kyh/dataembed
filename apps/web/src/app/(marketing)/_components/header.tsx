"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MenuIcon, XIcon } from "lucide-react";
import { Logo } from "@repo/ui/components/logo";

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
 * card under the bar, closed by a link, Escape or a click anywhere else.
 */
export const Header = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const closeMenu = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node && headerRef.current?.contains(event.target))) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header ref={headerRef} className="fixed inset-x-0 top-0 z-50">
      <Wrapper className="pt-3">
        <div className="bg-muted flex h-12 items-center justify-between gap-8 rounded-xl pr-2 pl-4">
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
          <button
            type="button"
            aria-controls="site-menu"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            onClick={() => setMenuOpen((open) => !open)}
            className="text-foreground flex size-8 items-center justify-center rounded-md lg:hidden"
          >
            {menuOpen ? <XIcon className="size-5" /> : <MenuIcon className="size-5" />}
          </button>
        </div>
      </Wrapper>
      {menuOpen ? (
        <div
          id="site-menu"
          className="absolute inset-x-0 top-full pt-2 transition duration-200 ease-out starting:-translate-y-2 starting:opacity-0 lg:hidden"
        >
          <Wrapper>
            <div className="bg-card shadow-foreground/5 flex flex-col gap-10 rounded-xl p-6 shadow-xl">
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
            </div>
          </Wrapper>
        </div>
      ) : null}
    </header>
  );
};
