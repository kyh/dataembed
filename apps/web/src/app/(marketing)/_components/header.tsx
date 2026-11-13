"use client";

import { useState } from "react";
import Link from "next/link";
import { MenuIcon, XIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Logo } from "@repo/ui/components/logo";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@repo/ui/components/sheet";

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
  signedIn: { href: APP_ENTRY_PATH, label: "Open app" },
  signedOut: { href: "/auth/login", label: "Sign in" },
};

/** Inline links from `lg` up; below it, a menu button opens them in a sheet from the top. */
export const Header = () => {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="bg-base-950 fixed inset-x-0 top-0 z-51 mx-auto w-full">
      <Wrapper variant="paddinglessDesktop" className="border-base-800 border-b py-4 lg:py-8">
        <div className="flex items-center justify-between gap-12">
          <Link href="/" className="flex items-center gap-2 text-xs text-white">
            <span className="sr-only">Go to homepage</span>
            <Logo className="h-8" />
            {siteConfig.name}
          </Link>
          <nav aria-label="Main" className="mr-auto hidden lg:block">
            <ul className="flex items-center gap-6 text-xs">
              {HEADER_LINKS.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="hover:text-base-400 text-white">
                    {link.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="hidden items-center gap-4 lg:flex">
            <SessionCta variant="muted" {...APP_CTA} />
          </div>
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              render={
                <Button size="icon" variant="muted" aria-label="Open menu" className="lg:hidden" />
              }
            >
              <MenuIcon />
            </SheetTrigger>
            <SheetContent
              side="top"
              showCloseButton={false}
              className="border-base-800 bg-base-950 z-60 gap-8 px-4 pt-16 pb-8 text-white"
            >
              <SheetTitle className="sr-only">Menu</SheetTitle>
              <SheetClose
                render={
                  <Button
                    size="icon"
                    variant="muted"
                    aria-label="Close menu"
                    className="absolute top-4 right-4"
                  />
                }
              >
                <XIcon />
              </SheetClose>
              <nav aria-label="Main">
                <ul className="grid grid-cols-2 gap-4 text-sm">
                  {HEADER_LINKS.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        onNavigate={() => setMenuOpen(false)}
                        className="hover:text-base-400 text-white"
                      >
                        {link.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              <div>
                <SessionCta variant="muted" {...APP_CTA} onNavigate={() => setMenuOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </Wrapper>
    </div>
  );
};
