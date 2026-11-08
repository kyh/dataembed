import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { NotFoundState } from "@/components/app/error-state";
import { ObjectSettings } from "@/components/objects/object-settings";
import { fetchOrMissing, HydrateClient, orpc, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Object settings",
};

const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/settings/objects/[slug]">, "params">) => {
  const { slug, workspace } = await params;
  await requireMember(workspace, settingsHref(workspace, `objects/${slug}`));
  // workspace.get settles first: the admin-only controls render from it (useMayCall).
  const [schema] = await Promise.all([
    fetchOrMissing(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
  ]);
  if (schema.missing !== undefined) {
    return <NotFoundState message={schema.missing} withHeader={false} workspace={workspace} />;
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
