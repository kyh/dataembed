import type { Metadata } from "next";
import { Suspense } from "react";
import { objectHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { RecordsView, RecordsViewSkeleton } from "@/components/records/records-view";
import { titleFromRead } from "@/lib/page-metadata";
import { fetchQuery, fetchRead, HydrateClient, orpc, prefetch } from "@/orpc/server";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/objects/[slug]">): Promise<Metadata> => {
  const { slug, workspace } = await params;
  return titleFromRead(
    () => fetchQuery(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    ({ object }) => object.labelPlural,
    "Records",
  );
};

// The slug is URL data and the records are per-viewer, so the gate, the prefetch and the grid
// stream in behind Suspense; the skeleton prerenders. An unknown or unreadable slug renders its
// failure here, on the server, rather than failing the grid's read during SSR.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]/objects/[slug]">, "params">) => {
  const { slug, workspace } = await params;
  await requireMember(workspace, objectHref(workspace, slug));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  const schema = await fetchRead(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );
  if (schema.kind === "unavailable") {
    return <FailureState failure={schema.failure} back={backHome(workspace)} withHeader />;
  }
  return (
    <HydrateClient>
      <RecordsView slug={slug} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]">) => (
  <Suspense fallback={<RecordsViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
