import type { Metadata } from "next";
import { Suspense } from "react";

import { recordHref } from "@repo/contract/record/record-schema";
import { requireMember } from "@/auth/require-member";
import { NotFoundState } from "@/components/app/error-state";
import { RecordView, RecordViewSkeleton } from "@/components/record/record-view";
import { fetchOrMissing, HydrateClient, orpc, prefetch, prefetchSettled } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Record",
};

// URL data and per-viewer records: everything streams in behind Suspense. An unknown object or
// record renders its not-found state here, on the server.
const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/objects/[slug]/[recordId]">, "params">) => {
  const { recordId, slug, workspace } = await params;
  await requireMember(workspace, recordHref(workspace, slug, recordId));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  // The layout (keyed by the URL's slug, as the page reads it) and the viewer's role (the
  // Customize button reads it: useMayCall) settle with the object, so the server renders the
  // sections and the button exactly as the hydrated page does.
  const [schema] = await Promise.all([
    fetchOrMissing(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchSettled(
      orpc.layouts.get.queryOptions({ input: { object: slug, surface: "record", workspace } }),
    ),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
  ]);
  if (schema.missing !== undefined) {
    return <NotFoundState message={schema.missing} withHeader workspace={workspace} />;
  }
  // The record page reads the record by object id (see RecordView), so the key matches here.
  const record = await fetchOrMissing(
    orpc.records.get.queryOptions({
      input: { object: schema.data.object.id, recordId, workspace },
    }),
  );
  if (record.missing !== undefined) {
    return <NotFoundState message={record.missing} withHeader workspace={workspace} />;
  }
  return (
    <HydrateClient>
      <RecordView slug={slug} recordId={recordId} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => (
  <Suspense fallback={<RecordViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
