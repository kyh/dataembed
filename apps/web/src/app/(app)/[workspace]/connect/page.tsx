import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { PageHeader } from "@/components/app/page-header";
import { ConnectChoice } from "@/components/data-sources/connect-choice";
import { HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Connect your data",
};

const Gated = async ({ params }: Pick<PageProps<"/[workspace]/connect">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, workspacePath(workspace, "/connect"));
  prefetch(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  // Settled before rendering: who may connect comes from the viewer's role (useMayCall).
  await prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } }));
  return (
    <HydrateClient>
      <ConnectChoice />
    </HydrateClient>
  );
};

/** Where a workspace gets its data: its own Postgres, or the sample. */
const Page = ({ params }: PageProps<"/[workspace]/connect">) => (
  <>
    <PageHeader title="Connect your data" />
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 md:px-8 md:py-10">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Where do your records live?</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Connect a Postgres database and work on its tables in place, or start with a sample.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-52" />}>
        <Gated params={params} />
      </Suspense>
    </div>
  </>
);

export default Page;
