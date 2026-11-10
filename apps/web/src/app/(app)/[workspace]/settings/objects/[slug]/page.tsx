import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { objectSettingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { ObjectSettings } from "@/components/objects/object-settings";
import { fetchRead, HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Object settings",
};

const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/settings/objects/[slug]">, "params">) => {
  const { slug, workspace } = await params;
  await requireMember(workspace, objectSettingsHref(workspace, slug));
  // workspace.get settles first: the admin-only controls render from it (useMayCall).
  const [schema] = await Promise.all([
    fetchRead(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
  ]);
  if (schema.kind === "unavailable") {
    return <FailureState failure={schema.failure} back={backHome(workspace)} withHeader={false} />;
  }
  return (
    <HydrateClient>
      <ObjectSettings slug={slug} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/settings/objects/[slug]">) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
