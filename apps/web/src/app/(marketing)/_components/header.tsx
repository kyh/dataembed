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

/** Inline links from `md` up; below it, a menu button opens them in a sheet from the top. */
export const Header = () => {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="bg-base-950 fixed inset-x-0 top-0 z-51 mx-auto w-full">
      <Wrapper variant="paddinglessDesktop" className="border-base-800 border-b py-4 lg:py-8">
        <div className="flex items-center justify-between md:justify-start md:gap-12">
          <Link href="/" className="text-white">
            <span className="sr-only">Go to homepage</span>
            <Logo className="h-8" />
          </Link>
          <nav aria-label="Main" className="hidden flex-1 items-center md:flex">
            <div className="mr-auto flex gap-4">
              {HEADER_LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="hover:text-base-600 text-xs text-white"
                >
                  {link.title}
                </Link>
              ))}
            </div>
            <SessionCta variant="muted" {...APP_CTA} />
          </nav>
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger
              render={
                <Button size="icon" variant="muted" aria-label="Open menu" className="md:hidden" />
              }
            >
              <MenuIcon />
            </SheetTrigger>
            <SheetContent
              side="top"
              showCloseButton={false}
              className="border-base-800 bg-base-950 z-60 gap-12 px-8 py-12 text-white"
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
              <nav aria-label="Main" className="flex flex-col items-start gap-2">
                {HEADER_LINKS.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    onNavigate={() => setMenuOpen(false)}
                    className="hover:text-base-600 text-2xl text-white"
                  >
                    {link.title}
                  </Link>
                ))}
              </nav>
              <div>
                {/* Closed before it navigates: the route is kept for Back, menu state included. */}
                <SessionCta variant="muted" {...APP_CTA} onNavigate={() => setMenuOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </Wrapper>
    </div>
  );
};
