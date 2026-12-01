import { mayCall } from "@repo/contract/procedure-access";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";

import { requireMember } from "#/auth/require-member.ts";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { ViewLinkList } from "#/components/view-links/view-link-list.tsx";
import { HydrateClient, orpc, prefetchSettled } from "#/orpc/server.tsx";

export const metadata: Metadata = {
  title: "Public links",
};

const DESCRIPTION =
  "Views published as read-only pages anyone with the link can open, without an account. Publish one from a view's menu; revoke it here or there.";

const Page = async ({ params }: PageProps<"/[workspace]/settings/links">) => {
  const { workspace: slug } = await params;
  const { workspace } = await requireMember(slug, settingsHref(slug, "links"));
  const mayList = mayCall(["viewLinks", "list"], workspace.role);

  if (mayList) {
    await prefetchSettled(
      orpc.viewLinks.list.queryOptions({ input: { view: undefined, workspace: slug } }),
    );
  }

  return (
    <HydrateClient>
      <SettingsPage title="Public links" description={DESCRIPTION}>
        {mayList ? (
          <ViewLinkList />
        ) : (
          <p className="text-sm text-muted-foreground">
            Only workspace owners and admins publish and manage public links.
          </p>
        )}
      </SettingsPage>
    </HydrateClient>
  );
};

export default Page;
