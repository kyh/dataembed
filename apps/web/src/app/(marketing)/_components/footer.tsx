import Link from "next/link";
import { buttonVariants } from "@repo/ui/components/button";
import { Logo } from "@repo/ui/components/logo";

import { siteConfig } from "@/lib/site-config";
import { SiteLink } from "@/lib/site-link";
import { StripesBG } from "./stripes-bg";
import { Text } from "./text";
import { Wrapper } from "./wrapper";

interface FooterLink {
  label: string;
  href: string;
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
      { href: "/#how-it-works", label: "How it works" },
      { href: "/docs/agents", label: "Agents & MCP" },
      { href: "/docs/plugins", label: "Plugins" },
      { href: "/docs/api", label: "API" },
    ],
  },
  {
    heading: "Community",
    links: [
      {
        href: siteConfig.authorGithub,
        label: "GitHub",
      },
      {
        href: siteConfig.x,
        label: "X",
      },
    ],
  },
  {
    crawlerLinks: [{ href: "/about", label: "About" }],
    heading: "Support",
    links: [
      {
        href: "/docs",
        label: "Docs",
      },
      {
        href: "/contact",
        label: "Contact",
      },
    ],
  },
];

const legalLinks: FooterLink[] = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Use" },
];

export const Footer = () => (
  <footer>
    <Wrapper variant="paddinglessDesktop" className="relative overflow-hidden py-12">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-3">
        <div>
          <Link href="/" className="flex items-center gap-2 text-sm text-white">
            <span className="sr-only">Go to homepage</span>
            <Logo className="h-6" />
            {siteConfig.name}
          </Link>
          <Text tag="p" variant="textSM" className="text-base-400 mt-4 max-w-xs text-balance">
            The CRM you can rebuild: your Postgres, your agent, your views, your plugins.
          </Text>
          <Link
            href="/docs/getting-started"
            className={buttonVariants({ className: "mt-8", variant: "alternative" })}
          >
            Get started
          </Link>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 md:grid-cols-3 lg:col-span-2">
          {footerLinks.map((section) => (
            <div key={section.heading}>
              <Text tag="h2" variant="textSM" className="text-white">
                {section.heading}
              </Text>
              <ul className="text-base-400 mt-4 flex flex-col gap-2 text-sm">
                {section.links.map((link) => (
                  <li key={link.label}>
                    <SiteLink href={link.href} className="hover:text-white">
                      {link.label}
                    </SiteLink>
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
        </nav>
      </div>
      <div className="border-base-800 mt-12 flex flex-col justify-between gap-4 border-t pt-8 sm:flex-row">
        <Text tag="p" variant="textXS" className="text-base-400">
          © {siteConfig.name}
        </Text>
        <ul className="text-base-400 flex gap-4 text-xs">
          {legalLinks.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className="hover:text-white">
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <StripesBG variant="light" className="clip-rect-inset mt-12 p-20 lg:py-62" />
    </Wrapper>
  </footer>
);
