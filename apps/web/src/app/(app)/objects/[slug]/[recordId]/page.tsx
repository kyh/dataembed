import type { Metadata } from "next";
import { Suspense } from "react";

import { recordHref } from "@repo/contract/record/record-schema";
import { requireUser } from "@/auth/require-user";
import { NotFoundState } from "@/components/app/error-state";
import { RecordView, RecordViewSkeleton } from "@/components/record/record-view";
import { fetchOrMissing, HydrateClient, orpc, prefetch, TabWorkspaceGate } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Record",
};

interface PageProps {
  params: Promise<{ recordId: string; slug: string }>;
}

// URL data and per-viewer records: everything below the shell streams in behind Suspense. An
// unknown object or record renders its not-found state here, on the server.
const Gated = async ({ params }: PageProps) => {
  const { recordId, slug } = await params;
  await requireUser(recordHref(slug, recordId));
  prefetch(orpc.objects.list.queryOptions({ input: {} }));
  const schema = await fetchOrMissing(orpc.objects.get.queryOptions({ input: { object: slug } }));
  if (schema.missing !== undefined) {
    return (
      <>
        <TabWorkspaceGate />
        <NotFoundState message={schema.missing} withHeader />
      </>
    );
  }
  // The record page reads the record by object id (see RecordView), so the key matches here.
  const record = await fetchOrMissing(
    orpc.records.get.queryOptions({ input: { object: schema.data.object.id, recordId } }),
  );
  if (record.missing !== undefined) {
    return (
      <>
        <TabWorkspaceGate />
        <NotFoundState message={record.missing} withHeader />
      </>
    );
  }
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
