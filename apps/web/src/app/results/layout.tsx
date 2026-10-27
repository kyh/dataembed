import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";

import { ClaimAnonSessions } from "@/auth/claim-anon-sessions";
import { noIndex } from "@/lib/page-metadata";

import { SessionNav } from "./_components/session-nav";

/** Per-viewer pages: never in a search index. */
export const metadata: Metadata = { robots: noIndex };

interface LayoutProps {
  children: React.ReactNode;
}

const Layout = (props: LayoutProps) => (
  <div className="flex min-h-dvh flex-col">
    <ClaimAnonSessions />
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4">
        <Link href="/" className="flex items-center">
          <span className="sr-only">Go to homepage</span>
          <Logo className="h-8 w-8" />
        </Link>
        {/* usePathname is URL data; the nav renders nothing until the session resolves anyway. */}
        <Suspense fallback={null}>
          <SessionNav />
        </Suspense>
      </div>
    </header>
    <main className="mx-auto w-full max-w-6xl flex-1 px-4">{props.children}</main>
  </div>
);

export default Layout;
