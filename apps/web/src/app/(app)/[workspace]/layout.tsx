import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";

import { getSession } from "#/auth/auth-server.ts";
import { requireMember } from "#/auth/require-member.ts";
import { AppShell, AppShellSkeleton } from "#/components/app/app-shell.tsx";
import { DesktopConnectionLink } from "#/components/app/desktop-connection-link.tsx";
import { DesktopNotifications } from "#/components/app/desktop-notifications.tsx";
import { FollowActivity } from "#/components/app/follow-activity.tsx";
import { PageContextProvider } from "#/components/app/page-context.tsx";
import { SidebarProvider } from "#/components/app/sidebar-provider.tsx";
import { WorkspaceMenu } from "#/components/app/workspace-menu.tsx";
import { WorkspaceProvider } from "#/components/app/workspace-provider.tsx";
import { BESIDE_COOKIE } from "#/components/beside/beside-cookie.ts";
import { BesideProvider } from "#/components/beside/beside-provider.tsx";
import { Beside } from "#/components/beside/beside.tsx";
import { noIndex } from "#/lib/page-metadata.ts";
import { HydrateClient, orpc, prefetchLayoutSettled, prefetchSettled } from "#/orpc/server.tsx";
import { PluginHostProvider } from "#/plugin-host/plugin-host-provider.tsx";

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
  const besideOpen = requestCookies.get(BESIDE_COOKIE)?.value === "true";

  const snapshot = [
    orpc.workspaces.get.queryKey({ input: { workspace } }),
    objects.queryKey,
    ...shell,
  ];

  return (
    <WorkspaceProvider slug={workspace}>
      <PageContextProvider>
        <BesideProvider defaultOpen={besideOpen}>
          <SidebarProvider>
            <PluginHostProvider>
              <HydrateClient queries={snapshot}>
                <FollowActivity />
                <DesktopNotifications />
                <DesktopConnectionLink />
                <AppShell
                  beside={<Beside />}
                  modal={modal}
                  user={<WorkspaceMenu email={session.user.email} name={session.user.name} />}
                >
                  {children}
                </AppShell>
              </HydrateClient>
            </PluginHostProvider>
          </SidebarProvider>
        </BesideProvider>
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
