import type { Metadata } from "next";
import Link from "next/link";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { ShaderPanel } from "@/components/site/shader-panel";
import { siteButtonVariants } from "@/components/site/site-button";
import { SiteTheme } from "@/components/site/site-theme";
import { Text, TwoTone } from "@/components/site/text";
import { notFoundRecoveryLinks } from "@/lib/agent/markdown";
import { SiteLink } from "@/lib/site-link";

export const metadata: Metadata = {
  title: "Page not found",
};

/**
 * Any page that doesn't exist, a workspace's among them: one with no such slug, or one the
 * viewer isn't a member of (never was, or was removed) — the same page either way, so it never
 * tells whether a workspace exists. "Open your workspace" opens the one they used last.
 */
const NotFound = () => (
  <SiteTheme className="h-svh p-3">
    <ShaderPanel seed={15} className="h-full">
      <div className="bg-background relative flex w-80 flex-col rounded-xl p-5">
        <span className="text-muted-foreground text-sm">404</span>
        <Text tag="h1" variant="textXL" className="mt-6 tracking-tight">
          <TwoTone lead="This page doesn't exist." rest="It moved, or it never did." />
        </Text>
        <Text variant="textSM" className="text-muted-foreground mt-4 text-pretty">
          The link may be wrong, or the page is in a workspace you&apos;re not a member of.
        </Text>
        <div className="mt-6 grid grid-cols-[auto_1fr] gap-2">
          <Link href="/" className={siteButtonVariants({ className: "col-span-2", size: "xs" })}>
            Go home
          </Link>
          <Link
            href={APP_ENTRY_PATH}
            className={siteButtonVariants({ size: "xs", variant: "muted" })}
          >
            Open your workspace
          </Link>
          <Link href="/docs" className={siteButtonVariants({ size: "xs", variant: "muted" })}>
            Read the docs
          </Link>
        </div>
        <ul className="text-muted-foreground mt-6 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {notFoundRecoveryLinks
            .filter((link) => link.href !== "/" && link.href !== "/docs")
            .map((link) => (
              <li key={link.label}>
                <SiteLink href={link.href} className="hover:text-foreground duration-200">
                  {link.label}
                </SiteLink>
              </li>
            ))}
        </ul>
      </div>
    </ShaderPanel>
  </SiteTheme>
);

export default NotFound;
