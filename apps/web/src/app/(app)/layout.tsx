import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { AppShell } from "@/components/app/app-shell";
import { PageContextProvider } from "@/components/app/page-context";
import { UserMenu } from "@/components/app/user-menu";
import { getSession } from "@/lib/auth-server";

interface LayoutProps {
  children: React.ReactNode;
}

// Auth gating lives in each page via requireUser (a layout can't know the current pathname, and
// the proxy's cookie check is only an optimistic redirect): every page under (app) calls
// requireUser itself. The session read sits behind Suspense so the shell prerenders; only the
// user menu waits on the request.
const SidebarUser = async () => {
  const session = await getSession();
  return session?.user ? <UserMenu email={session.user.email} name={session.user.name} /> : null;
};

const UserMenuFallback = () => (
  <div className="flex items-center gap-2 px-2 py-1.5">
    <Skeleton className="size-6 rounded-full" />
    <Skeleton className="h-4 w-32" />
  </div>
);

const Layout = (props: LayoutProps) => (
  <PageContextProvider>
    <AppShell
      user={
        <Suspense fallback={<UserMenuFallback />}>
          <SidebarUser />
        </Suspense>
      }
    >
      {props.children}
    </AppShell>
  </PageContextProvider>
);

export default Layout;
