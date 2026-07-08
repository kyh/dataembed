import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Logo } from "@repo/ui/components/logo";

import { auth } from "@repo/api/auth/auth";

export const metadata: Metadata = {
  title: "Websets",
  description: "Your websets",
};

type LayoutProps = {
  children: React.ReactNode;
};

const Layout = async (props: LayoutProps) => {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user) {
    redirect("/auth/login");
  }

  return (
    <div className="min-h-dvh">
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
          <span className="text-muted-foreground text-sm">{session.user.email}</span>
        </div>
      </header>
      <main className="container py-8">{props.children}</main>
    </div>
  );
};

export default Layout;
