import Link from "next/link";
import { Logo } from "@repo/ui/components/logo";

import { ClaimAnonSessions } from "@/auth/claim-anon-sessions";

import { SessionNav } from "./_components/session-nav";

type LayoutProps = {
  children: React.ReactNode;
};

const Layout = (props: LayoutProps) => {
  return (
    <div className="flex min-h-dvh flex-col">
      <ClaimAnonSessions />
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4">
          <Link href="/" className="flex items-center">
            <span className="sr-only">Go to homepage</span>
            <Logo className="h-8 w-8" />
          </Link>
          <SessionNav />
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4">{props.children}</main>
    </div>
  );
};

export default Layout;
