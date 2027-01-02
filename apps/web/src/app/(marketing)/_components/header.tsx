import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { Logo } from "@repo/ui/components/logo";
import Link from "next/link";

import { siteConfig } from "#/lib/site-config.ts";

import { SessionCta } from "./session-cta.tsx";
import { SiteMenu } from "./site-menu.tsx";
import { Wrapper } from "./wrapper.tsx";

const HEADER_LINKS = [
  { href: "/#features", title: "Features" },
  { href: "/#examples", title: "Examples" },
  { href: "/#how-it-works", title: "How it works" },
  { href: "/#agents", title: "Agents" },
  { href: "/#faq", title: "FAQ" },
  { href: "/docs", title: "Docs" },
];

const APP_CTA = {
  signedIn: { href: APP_ENTRY_PATH, label: "Open your workspace" },
  signedOut: { href: "/auth/login", label: "Sign in" },
};

/** A bar fixed to the top: its links inline from `lg` up; below it, in the menu (`SiteMenu`). */
export const Header = () => (
  <header className="fixed inset-x-0 top-0 z-50">
    <Wrapper className="pt-3">
      <div className="bg-muted flex h-12 items-center justify-between gap-8 rounded-xl pr-2 pl-4">
        <Link href="/" className="text-foreground flex items-center gap-2">
          <Logo aria-hidden="true" className="size-5" />
          <span className="text-lg leading-none font-medium tracking-tight">{siteConfig.name}</span>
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
        <SessionCta size="xs" variant="card" className="hidden lg:inline-flex" {...APP_CTA} />
        <SiteMenu cta={APP_CTA} links={HEADER_LINKS} />
      </div>
    </Wrapper>
  </header>
);
