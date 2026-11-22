import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { AppShell, AppShellSkeleton } from "@/components/app/app-shell";
import { DesktopConnectionLink } from "@/components/app/desktop-connection-link";
import { DesktopNotifications } from "@/components/app/desktop-notifications";
import { FollowActivity } from "@/components/app/follow-activity";
import { SidebarSections, WorkspaceName } from "@/components/app/app-sidebar";
import { PageContextProvider } from "@/components/app/page-context";
import { UserMenu } from "@/components/app/user-menu";
import { WorkspaceProvider } from "@/components/app/workspace-provider";
import { ASIDE_COOKIE } from "@/components/layout/aside-cookie";
import { AsideProvider } from "@/components/layout/aside-provider";
import { ShellAside } from "@/components/layout/shell-aside";
import { getSession } from "@/lib/auth-server";
import { noIndex } from "@/lib/page-metadata";
import { HydrateClient, orpc, prefetchLayoutSettled, prefetchSettled } from "@/orpc/server";
import { PluginHostProvider } from "@/plugins/plugin-host-provider";

export const metadata: Metadata = { robots: noIndex };

const WorkspaceFrame = async ({ children, params, peek }: LayoutProps<"/[workspace]">) => {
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
  const asideOpen = requestCookies.get(ASIDE_COOKIE)?.value === "true";

  const snapshot = [
    orpc.workspace.get.queryKey({ input: { workspace } }),
    objects.queryKey,
    ...shell,
  ];

  return (
    <WorkspaceProvider slug={workspace}>
      <PageContextProvider>
        <AsideProvider defaultOpen={asideOpen}>
          <PluginHostProvider>
            <HydrateClient queries={snapshot}>
              <FollowActivity />
              <DesktopNotifications />
              <DesktopConnectionLink />
              <AppShell
                aside={<ShellAside />}
                sidebar={{
                  sections: <SidebarSections />,
                  user: <UserMenu email={session.user.email} name={session.user.name} />,
                  workspace: <WorkspaceName />,
                }}
              >
                {children}
              </AppShell>
              {peek}
            </HydrateClient>
          </PluginHostProvider>
        </AsideProvider>
      </PageContextProvider>
    </WorkspaceProvider>
  );
};

const Layout = (props: LayoutProps<"/[workspace]">) => (
  <Suspense fallback={<AppShellSkeleton />}>
    <WorkspaceFrame {...props} />
  </Suspense>
);

export default Layout;
