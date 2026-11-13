import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";
import { cn } from "cn";

import { siteConfig } from "@/lib/site-config";
import { SiteLink } from "@/lib/site-link";

import { Grid } from "./grid";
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

const FOOTER_SECTIONS: FooterSection[] = [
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
      { href: siteConfig.authorGithub, label: "GitHub" },
      { href: siteConfig.x, label: "X" },
    ],
  },
  {
    crawlerLinks: [{ href: "/about", label: "About" }],
    heading: "Support",
    links: [
      { href: "/docs", label: "Docs" },
      { href: "/contact", label: "Contact" },
    ],
  },
];

const LEGAL_LINKS: FooterLink[] = [
  { href: "/privacy", label: "Privacy Policy" },
  { href: "/terms", label: "Terms of Use" },
];

export const Footer = () => (
  <footer>
    <Wrapper className="pb-3">
      <div className="bg-muted rounded-xl p-8">
        <Grid className="gap-y-16">
          <div className="col-span-12 lg:col-span-5">
            <Link href="/" className="text-foreground flex w-fit items-center gap-2">
              <Logo aria-hidden="true" className="size-5" />
              <span className="text-lg leading-none font-medium tracking-tight">
                {siteConfig.name}
              </span>
            </Link>
            <p className="mt-24 max-w-sm text-2xl tracking-tight text-balance">
              <span className="text-foreground">The CRM you can rebuild.</span>{" "}
              <span className="text-muted-foreground">
                Your Postgres, your agent, your views, your plugins.
              </span>
            </p>
          </div>
          {FOOTER_SECTIONS.map((section, index) => (
            <div
              key={section.heading}
              className={cn(
                "col-span-6 sm:col-span-4 lg:col-span-2",
                index === 0 && "lg:col-start-7",
              )}
            >
              <h3 className="text-foreground text-sm">{section.heading}</h3>
              <ul className="text-muted-foreground mt-4 flex flex-col gap-3 text-sm">
                {section.links.map((link) => (
                  <li key={link.label}>
                    <SiteLink href={link.href} className="hover:text-foreground duration-200">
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
        </Grid>
        <div className="text-muted-foreground mt-24 flex flex-col justify-between gap-4 text-sm sm:flex-row sm:items-center">
          <p>&copy; {siteConfig.name}</p>
          <ul className="flex items-center gap-6">
            {LEGAL_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="hover:text-foreground duration-200">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Wrapper>
  </footer>
);
