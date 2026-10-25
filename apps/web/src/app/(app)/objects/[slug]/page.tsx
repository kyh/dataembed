import type { Metadata } from "next";
import { Suspense } from "react";

import { requireUser } from "@/auth/require-user";
import { RecordsView, RecordsViewSkeleton } from "@/components/records/records-view";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Records",
};

interface PageProps {
  params: Promise<{ slug: string }>;
}

// The slug is URL data and the records are per-viewer, so the gate, the prefetch and the grid
// stream in behind Suspense; the shell and the skeleton prerender.
const Gated = async ({ params }: PageProps) => {
  const { slug } = await params;
  await requireUser(`/objects/${slug}`);
  prefetch(orpc.objects.get.queryOptions({ input: { object: slug } }));
  prefetch(orpc.objects.list.queryOptions());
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
