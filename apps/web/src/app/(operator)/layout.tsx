import { Logo } from "@repo/ui/components/logo";
import type { Metadata } from "next";
import Link from "next/link";

import { noIndex } from "#/lib/page-metadata.ts";
import { siteConfig } from "#/lib/site-config.ts";

export const metadata: Metadata = {
  robots: noIndex,
};

const Layout = (props: LayoutProps<"/">) => (
  <div className="flex min-h-dvh flex-col">
    <header className="border-b px-4 py-3">
      <Link href="/" className="flex w-fit items-center gap-2">
        <Logo aria-hidden="true" className="size-5" />
        <span className="font-medium">{siteConfig.name}</span>
      </Link>
    </header>
    <main className="flex-1">{props.children}</main>
  </div>
);

export default Layout;
