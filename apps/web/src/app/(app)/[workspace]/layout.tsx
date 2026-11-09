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

export const metadata: Metadata = { robots: noIndex };

/**
 * Signed out, it frames nothing: a layout can't know its path, so the page below redirects to sign
 * in and back. The sidebar and side panel hydrate from the server's snapshot: a client fetch could
 * answer before the page's boundary hydrates, which would then show data the server never rendered.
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
