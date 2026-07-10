import Link from "next/link";
import { headers } from "next/headers";
import { Logo } from "@repo/ui/components/logo";

import { auth } from "@repo/api/auth/auth";

import { ClaimAnonSessions } from "@/auth/claim-anon-sessions";

import { UserMenu } from "./_components/user-menu";

type LayoutProps = {
  children: React.ReactNode;
};

// Auth gating lives in each page via requireUser (layouts can't know the
// current pathname, and middleware doesn't deploy alongside eve's services
// config) — every page added under (dashboard) must call requireUser itself.
const Layout = async (props: LayoutProps) => {
  const session = await auth.api.getSession({ headers: await headers() });

  return (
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
          {session?.user ? <UserMenu email={session.user.email} /> : null}
        </div>
      </header>
      <main className="container py-8">{props.children}</main>
    </div>
  );
};

export default Layout;
