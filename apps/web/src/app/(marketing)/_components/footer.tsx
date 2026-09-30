import React from "react";
import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";

import { siteConfig } from "@/lib/site-config";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

interface FooterLink {
  label: string;
  href: string;
  external?: boolean;
}

interface FooterSection {
  heading: string;
  links: FooterLink[];
  /** In the HTML for crawlers and agents, but kept off the visible footer. */
  crawlerLinks?: { label: string; href: `/${string}` }[];
}

const footerLinks: FooterSection[] = [
  {
    heading: "Product",
    links: [
      { href: "/#features", label: "Features" },
      { href: "/#pricing", label: "Pricing" },
      { href: "/docs", label: "Docs" },
      { href: "/docs/self-hosting", label: "Self-hosted Guide" },
    ],
  },
  {
    heading: "Community",
    links: [
      {
        external: true,
        href: siteConfig.github,
        label: "GitHub",
      },
      {
        external: true,
        href: siteConfig.x,
        label: "X",
      },
    ],
  },
  {
    crawlerLinks: [
      { href: "/about", label: "About" },
      { href: "/contact", label: "Contact" },
    ],
    heading: "Support",
    links: [
      {
        href: "/docs",
        label: "Docs",
      },
      {
        external: true,
        href: `${siteConfig.github}/issues`,
        label: "Contact",
      },
    ],
  },
  {
    heading: "Legal",
    links: [
      {
        href: "/privacy",
        label: "Privacy Policy",
      },
      {
        href: "/terms",
        label: "Terms of Service",
      },
    ],
  },
];

export const Footer = () => (
  <footer>
    <Wrapper
      variant="paddinglessDesktop"
      className="relative overflow-hidden border-b border-white py-12"
    >
      <div className="relative grid grid-cols-1 gap-8 pb-24 lg:grid-cols-3">
        <div className="flex flex-col gap-2 text-white">
          <Link href="/">
            <span className="sr-only">Go to homepage</span>
            <Logo className="h-6" />
          </Link>
          <Text tag="p" variant="textSM" className="text-base-500 mt-1 text-balance">
            Search the web like a database. The open source alternative to Exa Websets.
          </Text>
        </div>
        <div className="grid grid-cols-2 gap-8 xl:col-span-2 xl:col-start-3">
          {footerLinks.map((section) => (
            <div key={section.heading}>
              <Text tag="h3" variant="textBase" className="font-display text-white">
                {section.heading}
              </Text>
              <ul className="text-base-600 mt-2 space-y-1 text-sm">
                {section.links.map((link) => (
                  <li key={link.label}>
                    {link.external ? (
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-white"
                      >
                        {link.label}
                      </a>
                    ) : (
                      <Link href={link.href} className="hover:text-white">
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
              {section.crawlerLinks ? (
                <ul className="sr-only">
                  {section.crawlerLinks.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href} prefetch={false} tabIndex={-1}>
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </div>
      </div>
      <StripesBG variant="light" className="clip-rect-inset mt-auto aspect-12/4 p-20 lg:-mx-px" />
    </Wrapper>
  </footer>
);
