import React from "react";
import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";

import { siteConfig } from "@/lib/site-config";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

type FooterLink = {
  label: string;
  href: string;
  external?: boolean;
};

type FooterSection = {
  heading: string;
  links: FooterLink[];
};

const footerLinks: FooterSection[] = [
  {
    heading: "Product",
    links: [
      { label: "Features", href: "/#features" },
      { label: "Pricing", href: "/#pricing" },
      { label: "Docs", href: "/docs" },
      { label: "Self-hosted Guide", href: "/docs/self-hosting" },
    ],
  },
  {
    heading: "Community",
    links: [
      {
        label: "GitHub",
        href: siteConfig.github,
        external: true,
      },
      {
        label: "X",
        href: siteConfig.x,
        external: true,
      },
    ],
  },
  {
    heading: "Support",
    links: [
      {
        label: "Docs",
        href: "/docs",
      },
      {
        label: "Contact",
        href: `${siteConfig.github}/issues`,
        external: true,
      },
    ],
  },
  {
    heading: "Legal",
    links: [
      {
        label: "Privacy Policy",
        href: "/privacy",
      },
      {
        label: "Terms of Service",
        href: "/terms",
      },
    ],
  },
];

export const Footer = () => {
  return (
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
                <ul role="list" className="text-base-600 mt-2 space-y-1 text-sm">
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
              </div>
            ))}
          </div>
        </div>
        <StripesBG variant="light" className="clip-rect-inset mt-auto aspect-12/4 p-20 lg:-mx-px" />
      </Wrapper>
    </footer>
  );
};
