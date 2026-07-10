"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Button } from "@repo/ui/components/button";
import { Logo } from "@repo/ui/components/logo";

import { authClient } from "@/auth/auth-client";
import { siteConfig } from "@/lib/site-config";
import { Wrapper } from "./wrapper";

type HeaderLink = {
  title: string;
  href: string;
  external?: boolean;
};

const headerLinks: HeaderLink[] = [
  {
    title: "Features",
    href: "/#features",
  },
  {
    title: "Pricing",
    href: "/#pricing",
  },
  {
    title: "Docs",
    href: "/docs",
  },
  {
    title: "GitHub",
    href: siteConfig.github,
    external: true,
  },
];

export const Header = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const { data: session } = authClient.useSession();

  const toggleMenu = (open: boolean) => {
    setIsMenuOpen(open);
  };

  return (
    <div id="nav-wrapper" className="bg-base-950 fixed inset-x-0 top-0 z-51 mx-auto w-full">
      <Wrapper variant="paddinglessDesktop" className="border-base-800 border-b py-4 lg:py-8">
        <div className="relative flex flex-col md:flex-row md:items-center md:justify-start md:gap-12">
          <div className="flex flex-row items-center justify-between">
            <Link href="/" className="flex items-center gap-2 text-xs text-white">
              <span className="sr-only">Go to homepage</span>
              <Logo className="h-8" />
            </Link>
            <Button
              id="menu-toggle"
              size="icon"
              variant="muted"
              className="md:hidden"
              onClick={() => toggleMenu(true)}
            >
              <svg className="size-4" stroke="currentColor" fill="none" viewBox="0 0 24 24">
                <path
                  id="menu-icon"
                  className={isMenuOpen ? "hidden" : "inline-flex"}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M4 6h16M4 12h16M4 18h16"
                />
                <path
                  id="close-icon"
                  className={isMenuOpen ? "inline-flex" : "hidden"}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </Button>
          </div>
          <nav
            id="header-menu"
            className={`fixed inset-0 flex h-full transform flex-col justify-between bg-black py-12 transition-all duration-300 ease-in-out md:relative md:inset-auto md:w-full md:bg-transparent md:bg-none md:p-0 lg:p-0 ${
              isMenuOpen
                ? "pointer-events-auto translate-y-0 opacity-100"
                : "pointer-events-none -translate-y-4 opacity-0 md:pointer-events-auto md:translate-y-0 md:opacity-100"
            }`}
          >
            <Button
              variant="muted"
              size="icon"
              id="menu-close"
              className="absolute top-4 right-4 md:hidden"
              aria-label="Close menu"
              onClick={() => toggleMenu(false)}
            >
              <span className="text-lg">×</span>
            </Button>
            <div className="relative flex h-full w-full flex-col items-start justify-start gap-12 overflow-hidden px-8 py-12 md:flex-row md:items-center md:px-0 md:py-0 md:text-left lg:overflow-visible">
              <div
                aria-hidden="true"
                className="bg-accent-vertical-stripes pointer-events-none absolute inset-0 my-12 ml-auto block w-[10%] md:hidden"
              ></div>

              <Link href="/" className="md:hidden">
                <span className="sr-only">Go to homepage</span>
                <Logo className="h-12 text-white" />
              </Link>
              <div className="relative flex flex-col gap-2 md:mr-auto md:flex-row md:gap-4">
                {headerLinks.map((link) =>
                  link.external ? (
                    <a
                      key={link.title}
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-base-600 text-2xl text-white md:text-xs"
                    >
                      {link.title}
                    </a>
                  ) : (
                    <Link
                      key={link.title}
                      href={link.href}
                      onClick={() => toggleMenu(false)}
                      className="hover:text-base-600 text-2xl text-white md:text-xs"
                    >
                      {link.title}
                    </Link>
                  ),
                )}
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-2">
                <Button
                  variant="muted"
                  render={
                    <Link
                      href={session ? "/websets" : "/auth/login"}
                      onClick={() => toggleMenu(false)}
                    />
                  }
                  nativeButton={false}
                >
                  {session ? "Your websets" : "Sign in"}
                </Button>
              </div>
            </div>
          </nav>
        </div>
      </Wrapper>
    </div>
  );
};
