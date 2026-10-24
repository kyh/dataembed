import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";

import { noIndex } from "@/lib/page-metadata";

export const metadata: Metadata = {
  description: "Sign in to Dataembed to build and save your websets.",
  robots: noIndex,
  title: "Authentication",
};

interface LayoutProps {
  children: React.ReactNode;
}

const Layout = (props: LayoutProps) => (
  <div className="relative container grid min-h-dvh flex-col items-center justify-center lg:max-w-none lg:grid-cols-2 lg:px-0">
    <div className="bg-muted relative hidden h-full flex-col border-r px-8 py-4 text-white md:py-10 lg:flex">
      <div className="absolute inset-0 bg-zinc-900" />
      <Link className="relative z-20 flex items-center" href="/">
        <Logo />
      </Link>
      <div className="relative z-20 mt-auto space-y-2">
        <p className="text-lg">Search the web like a database.</p>
        <p className="text-muted-foreground text-sm">
          Dataembed turns live web search into structured datasets you can filter, enrich, and
          export.
        </p>
      </div>
    </div>
    <div className="lg:p-8">{props.children}</div>
  </div>
);

export default Layout;
