import React from "react";
import Link from "next/link";
import { Logo } from "@repo/ui/logo";

import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const footerLinks = [
  {
    heading: "Product",
    links: [
      { label: "Features", href: "#features" },
      { label: "Pricing", href: "#pricing" },
      { label: "API Documentation", href: "/docs" },
      { label: "Self-hosted Guide", href: "/docs/deployment" },
      { label: "Changelog", href: "/changelog" },
    ],
  },
  {
    heading: "Community",
    links: [
      {
        label: "GitHub",
        href: "https://github.com/websearch/websearch",
      },
      {
        label: "Discord",
        href: "https://discord.gg/websearch",
      },
    ],
  },
  {
    heading: "Support",
    links: [
      {
        label: "Documentation",
        href: "/docs",
      },
      {
        label: "Help Center",
        href: "/help",
      },
      {
        label: "Contact Us",
        href: "/contact",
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
        className="borderb relative overflow-hidden border-white py-12"
      >
        <div className="relative grid grid-cols-1 gap-8 pb-24 lg:grid-cols-3">
          <div className="flex flex-col gap-2 text-white">
            <Link href="/">
              <span className="sr-only">Go to homepage</span>
              <Logo className="h-6" />
            </Link>
            <Text
              tag="p"
              variant="textSM"
              className="text-base-500 mt-1 text-balance"
            >
              Open source alternative to Exa Websets. Search the web like a
              database with natural language queries.
            </Text>
          </div>
          <div className="grid grid-cols-2 gap-8 xl:col-span-2 xl:col-start-3">
            {footerLinks.map((section, index) => (
              <div key={index}>
                <Text
                  tag="h3"
                  variant="textBase"
                  className="font-display text-white"
                >
                  {section.heading}
                </Text>
                <ul
                  role="list"
                  className="text-base-600 mt-2 space-y-1 text-sm"
                >
                  {section.links.map((link, linkIndex) => (
                    <li key={linkIndex}>
                      <a
                        title="Button to your page"
                        aria-label="your label"
                        href={link.href}
                        className="hover:text-white"
                      >
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
        <StripesBG
          variant="light"
          className="clip-rect-inset mt-auto aspect-12/4 p-20 lg:-mx-px"
        />
      </Wrapper>
    </footer>
  );
};
