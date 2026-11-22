import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";

import { getSession } from "@/auth/auth-server";
import { requireMember } from "@/auth/require-member";
import { AppShell, AppShellSkeleton } from "@/components/app/app-shell";
import { SidebarSections, WorkspaceName } from "@/components/app/app-sidebar";
import { DesktopConnectionLink } from "@/components/app/desktop-connection-link";
import { DesktopNotifications } from "@/components/app/desktop-notifications";
import { FollowActivity } from "@/components/app/follow-activity";
import { PageContextProvider } from "@/components/app/page-context";
import { UserMenu } from "@/components/app/user-menu";
import { WorkspaceProvider } from "@/components/app/workspace-provider";
import { SidePanel } from "@/components/side-panel/side-panel";
import { SIDE_PANEL_COOKIE } from "@/components/side-panel/side-panel-cookie";
import { SidePanelProvider } from "@/components/side-panel/side-panel-provider";
import { noIndex } from "@/lib/page-metadata";
import { HydrateClient, orpc, prefetchLayoutSettled, prefetchSettled } from "@/orpc/server";
import { PluginHostProvider } from "@/plugin-host/plugin-host-provider";

export const metadata: Metadata = { robots: noIndex };

const WorkspaceLayoutBody = async ({ children, modal, params }: LayoutProps<"/[workspace]">) => {
  const { workspace } = await params;
  const session = await getSession();

  if (!session?.user) {
    return <WorkspaceProvider slug={workspace}>{children}</WorkspaceProvider>;
  }

  await requireMember(workspace, workspacePath(workspace));
  const objects = orpc.objects.list.queryOptions({ input: { workspace } });

  const [shell] = await Promise.all([
    prefetchLayoutSettled({ surface: "shell", workspace }),
    prefetchSettled(objects),
  ]);

  const requestCookies = await cookies();
  const sidePanelOpen = requestCookies.get(SIDE_PANEL_COOKIE)?.value === "true";

  const snapshot = [
    orpc.workspaces.get.queryKey({ input: { workspace } }),
    objects.queryKey,
    ...shell,
  ];

  return (
    <WorkspaceProvider slug={workspace}>
      <PageContextProvider>
        <SidePanelProvider defaultOpen={sidePanelOpen}>
          <PluginHostProvider>
            <HydrateClient queries={snapshot}>
              <FollowActivity />
              <DesktopNotifications />
              <DesktopConnectionLink />
              <AppShell
                sidePanel={<SidePanel />}
                sidebar={{
                  sections: <SidebarSections />,
                  user: <UserMenu email={session.user.email} name={session.user.name} />,
                  workspace: <WorkspaceName />,
                }}
              >
                {children}
              </AppShell>
              {modal}
            </HydrateClient>
          </PluginHostProvider>
        </SidePanelProvider>
      </PageContextProvider>
    </WorkspaceProvider>
  );
};

const Layout = (props: LayoutProps<"/[workspace]">) => (
  <Suspense fallback={<AppShellSkeleton />}>
    <WorkspaceLayoutBody {...props} />
  </Suspense>
);

export default Layout;
