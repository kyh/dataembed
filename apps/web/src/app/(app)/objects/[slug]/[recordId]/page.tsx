import type { Metadata } from "next";
import { Suspense } from "react";

import { requireUser } from "@/auth/require-user";
import { RecordView, RecordViewSkeleton } from "@/components/record/record-view";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Record",
};

interface PageProps {
  params: Promise<{ recordId: string; slug: string }>;
}

// URL data and per-viewer records: everything below the shell streams in behind Suspense.
const Gated = async ({ params }: PageProps) => {
  const { recordId, slug } = await params;
  await requireUser(`/objects/${slug}/${encodeURIComponent(recordId)}`);
  prefetch(orpc.objects.get.queryOptions({ input: { object: slug } }));
  prefetch(orpc.objects.list.queryOptions());
  return (
    <HydrateClient>
      <RecordView slug={slug} recordId={recordId} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<RecordViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
