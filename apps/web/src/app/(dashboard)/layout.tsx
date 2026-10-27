import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";

import { getSession } from "@/lib/auth-server";

import { ClaimAnonSessions } from "@/auth/claim-anon-sessions";
import { noIndex } from "@/lib/page-metadata";

import { UserMenu } from "./_components/user-menu";

/** Per-viewer pages: never in a search index. */
export const metadata: Metadata = { robots: noIndex };

interface LayoutProps {
  children: React.ReactNode;
}

// Auth gating lives in each page via requireUser (layouts can't know the
// current pathname; the proxy's cookie check is only an optimistic redirect)
// — every page added under (dashboard) must call requireUser itself.
// The session read sits behind Suspense so the header and each page's shell
// prerender and prefetch; only the user menu waits on the request.
const HeaderUser = async () => {
  const session = await getSession();
  return session?.user ? <UserMenu email={session.user.email} /> : null;
};

const Layout = (props: LayoutProps) => (
  <div className="min-h-dvh">
    <ClaimAnonSessions />
    <header className="border-b">
      <div className="container flex h-14 items-center justify-between">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center">
            <Logo />
          </Link>
          <nav className="flex items-center gap-4 text-sm">
            <Link href="/websets" className="text-muted-foreground hover:text-foreground">
              Websets
            </Link>
            <Link href="/new" className="text-muted-foreground hover:text-foreground">
              New
            </Link>
          </nav>
        </div>
        <Suspense fallback={null}>
          <HeaderUser />
        </Suspense>
      </div>
    </header>
    <main className="container py-8">{props.children}</main>
  </div>
);

export default Layout;
