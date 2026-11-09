import type { Metadata } from "next";
import { Suspense } from "react";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { AppShell, AppShellSkeleton } from "@/components/app/app-shell";
import { SidebarSections, WorkspaceName } from "@/components/app/app-sidebar";
import { PageContextProvider } from "@/components/app/page-context";
import { UserMenu } from "@/components/app/user-menu";
import { WorkspaceProvider } from "@/components/app/workspace-provider";
import { ShellAside } from "@/components/layout/shell-aside";
import { RecordPeekProvider } from "@/components/record/record-peek";
import { getSession } from "@/lib/auth-server";
import { noIndex } from "@/lib/page-metadata";
import { HydrateClient, orpc, prefetchLayoutSettled, prefetchSettled } from "@/orpc/server";
import { PluginHostProvider } from "@/plugins/plugin-host-provider";

/** Per-viewer pages: never in a search index. */
export const metadata: Metadata = { robots: noIndex };

/**
 * The workspace's frame, for a member of the workspace the URL names (`requireMember`: anyone
 * else finds no such page). Signed out, it frames nothing: the page below sends the viewer to
 * sign in and back to that page (a layout can't know its path, so its own redirect would land
 * them on the workspace's home instead). The sidebar and the side panel hydrate from the server's
 * own snapshot of `workspace.get`, `objects.list` and the shell layout with its workspace plugins
 * (the sidebar's sections and the role-gated controls among them, the side panel's occupant): a
 * client fetch could answer before the page's boundary hydrates, and the page (which prefetches
 * the same queries in this request's cache) would then hydrate with data the server never
 * rendered. Signed in, plugin UI reaches the app through the host (`PluginHostProvider`), and a
 * link to a record peeks at it (`RecordPeekProvider`).
 */
const WorkspaceFrame = async ({ children, params }: LayoutProps<"/[workspace]">) => {
  const { workspace } = await params;
  const session = await getSession();
  if (!session?.user) {
    return <WorkspaceProvider slug={workspace}>{children}</WorkspaceProvider>;
  }
  await requireMember(workspace, workspacePath(workspace));
  const summary = orpc.workspace.get.queryOptions({ input: { workspace } });
  const objects = orpc.objects.list.queryOptions({ input: { workspace } });
  const [shell] = await Promise.all([
    prefetchLayoutSettled({ surface: "shell", workspace }),
    prefetchSettled(summary),
    prefetchSettled(objects),
  ]);
  const snapshot = [summary.queryKey, objects.queryKey, ...shell];
  return (
    <WorkspaceProvider slug={workspace}>
      <PageContextProvider>
        <PluginHostProvider>
          <RecordPeekProvider>
            <AppShell
              aside={
                <HydrateClient queries={snapshot}>
                  <ShellAside />
                </HydrateClient>
              }
              sidebar={{
                sections: (
                  <HydrateClient queries={snapshot}>
                    <SidebarSections />
                  </HydrateClient>
                ),
                user: <UserMenu email={session.user.email} name={session.user.name} />,
                workspace: (
                  <HydrateClient queries={snapshot}>
                    <WorkspaceName />
                  </HydrateClient>
                ),
              }}
            >
              {children}
            </AppShell>
          </RecordPeekProvider>
        </PluginHostProvider>
      </PageContextProvider>
    </WorkspaceProvider>
  );
};

// The gate reads the session and the URL, so the frame streams in behind Suspense; its skeleton
// prerenders. Each page also gates itself (`requireMember`): a navigation within the workspace
// renders the page again, not this layout.
const Layout = (props: LayoutProps<"/[workspace]">) => (
  <Suspense fallback={<AppShellSkeleton />}>
    <WorkspaceFrame {...props} />
  </Suspense>
);

export default Layout;
