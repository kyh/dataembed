import React from "react";
import Link from "next/link";
import { Logo } from "@repo/ui/logo";

import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

const footerLinks = [
  {
    heading: "Lorem ipsum",
    links: [
      { label: "Dolor sit amet", href: "/system/overview" },
      { label: "Consectetur adipiscing", href: "/system/buttons" },
      { label: "Elit sed do eiusmod", href: "/system/links" },
      { label: "Tempor incididunt", href: "/system/colors" },
      { label: "Ut labore et dolore", href: "/system/typography" },
    ],
  },
  {
    heading: "Ut enim ad minim",
    links: [
      {
        label: "Veniam quis nostrud",
        href: "https://www.lexingtonthemes.com/legal/license",
      },
      {
        label: "Exercitation ullamco",
        href: "https://www.lexingtonthemes.com/documentation",
      },
    ],
  },
  {
    heading: "Laboris nisi ut",
    links: [
      {
        label: "@aliquip_ex_ea",
        href: "https://twitter.com/lexingtonthemes",
      },
      {
        label: "@commodo_consequat",
        href: "https://twitter.com/Mike_Andreuzza",
      },
    ],
  },
  {
    heading: "Duis aute irure",
    links: [
      {
        label: "Dolor in reprehenderit",
        href: "https://lexingtonthemes.com/",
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
              Lorem ipsum dolor sit amet consectetur adipiscing elit sed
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
