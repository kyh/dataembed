import type { Metadata } from "next";
import { Suspense } from "react";

import { requireUser } from "@/auth/require-user";
import { NotFoundState } from "@/components/app/error-state";
import { RecordsView, RecordsViewSkeleton } from "@/components/records/records-view";
import {
  fetchOrMissing,
  HydrateClient,
  orpc,
  prefetch,
  prefetchSettled,
  TabWorkspaceGate,
} from "@/orpc/server";

export const metadata: Metadata = {
  title: "Records",
};

interface PageProps {
  params: Promise<{ slug: string }>;
}

// The slug is URL data and the records are per-viewer, so the gate, the prefetch and the grid
// stream in behind Suspense; the shell and the skeleton prerender. An unknown slug renders its
// not-found state here, on the server, rather than failing the grid's read during SSR.
const Gated = async ({ params }: PageProps) => {
  const { slug } = await params;
  await requireUser(`/objects/${slug}`);
  prefetch(orpc.objects.list.queryOptions({ input: {} }));
  // workspace.get settles first: the admin-only column menu items render from it
  // (useIsWorkspaceAdmin).
  const [schema] = await Promise.all([
    fetchOrMissing(orpc.objects.get.queryOptions({ input: { object: slug } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
  ]);
  if (schema.missing !== undefined) {
    return (
      <>
        <TabWorkspaceGate />
        <NotFoundState message={schema.missing} withHeader />
      </>
    );
  }
  return (
    <HydrateClient>
      <RecordsView slug={slug} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<RecordsViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
