import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { SettingsSection } from "@/components/settings/settings-nav";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";
import { getPluginApp } from "@/plugins/registry";

import { PluginDetail } from "../_components/plugin-detail";

export const metadata: Metadata = {
  title: "Plugin",
};

interface PageProps {
  params: Promise<{ pluginId: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { pluginId } = await params;
  await requireUser(`/settings/plugins/${pluginId}`);
  // Every plugin ships an app entry, so the client registry knows every id there is.
  if (!getPluginApp(pluginId)) {
    return (
      <SettingsSection title="Plugin not found" description={`There is no plugin "${pluginId}".`}>
        <Link href="/settings/plugins" className="text-sm font-medium underline underline-offset-2">
          All plugins
        </Link>
      </SettingsSection>
    );
  }
  prefetch(orpc.plugins.get.queryOptions({ input: { pluginId } }));
  return (
    <HydrateClient>
      <PluginDetail pluginId={pluginId} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
