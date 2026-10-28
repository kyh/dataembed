import type { Metadata } from "next";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { AppShell } from "@/components/app/app-shell";
import {
  ObjectLinks,
  ObjectLinksSkeleton,
  WorkspaceName,
  WorkspaceNameSkeleton,
} from "@/components/app/app-sidebar";
import { PageContextProvider } from "@/components/app/page-context";
import { StaleTabNotice } from "@/components/app/stale-tab-notice";
import { UserMenu } from "@/components/app/user-menu";
import { getSession } from "@/lib/auth-server";
import { noIndex } from "@/lib/page-metadata";
import { HydrateClient, orpc, prefetchSettled } from "@/orpc/server";
import { TabWorkspaceScope } from "@/orpc/tab-workspace";

/** Per-viewer pages: never in a search index. */
export const metadata: Metadata = { robots: noIndex };

interface LayoutProps {
  children: React.ReactNode;
}

// Auth gating lives in each page via requireUser (a layout can't know the current pathname, and
// the proxy's cookie check is only an optimistic redirect): every page under (app) calls
// requireUser itself. Session reads sit behind Suspense so the shell prerenders; only the
// sidebar's workspace name, object links and user menu wait on the request.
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

/**
 * Hands the sidebar the server's own snapshot of `workspace.get` and `objects.list`. Fetched here
 * rather than by the sidebar in the browser: a client fetch could answer before the page's
 * boundary hydrates, and the page (which prefetches the same queries in this request's cache)
 * would then hydrate with data the server never rendered.
 */
const SidebarData = async ({ children }: { children: ReactNode }) => {
  const workspace = orpc.workspace.get.queryOptions({ input: {} });
  const objects = orpc.objects.list.queryOptions({ input: {} });
  const session = await getSession();
  if (session?.user) {
    await Promise.all([prefetchSettled(workspace), prefetchSettled(objects)]);
  }
  return <HydrateClient queries={[workspace.queryKey, objects.queryKey]}>{children}</HydrateClient>;
};

const Layout = (props: LayoutProps) => (
  <PageContextProvider>
    {/* Why this tab just reloaded, when it was out of date. */}
    <StaleTabNotice />
    {/* Leaving the app (for the docs), the tab stops naming a workspace. */}
    <TabWorkspaceScope />
    <AppShell
      sidebar={{
        objects: (
          <Suspense fallback={<ObjectLinksSkeleton />}>
            <SidebarData>
              <ObjectLinks />
            </SidebarData>
          </Suspense>
        ),
        user: (
          <Suspense fallback={<UserMenuFallback />}>
            <SidebarUser />
          </Suspense>
        ),
        workspace: (
          <Suspense fallback={<WorkspaceNameSkeleton />}>
            <SidebarData>
              <WorkspaceName />
            </SidebarData>
          </Suspense>
        ),
      }}
    >
      {props.children}
    </AppShell>
  </PageContextProvider>
);

export default Layout;
