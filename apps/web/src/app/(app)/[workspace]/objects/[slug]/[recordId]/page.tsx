import type { Metadata } from "next";
import { Suspense } from "react";

import { recordHref } from "@repo/contract/record/record-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { RecordView, RecordViewSkeleton } from "@/components/record/record-view";
import {
  fetchRead,
  HydrateClient,
  orpc,
  prefetch,
  prefetchLayoutSettled,
  prefetchSettled,
} from "@/orpc/server";

export const metadata: Metadata = {
  title: "Record",
};

// URL data and per-viewer records: everything streams in behind Suspense. An unknown or
// unreadable object or record renders its failure here, on the server.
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
    fetchRead(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchLayoutSettled({ object: slug, surface: "record", workspace }),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: { workspace } })),
  ]);
  if (schema.kind === "unavailable") {
    return <FailureState failure={schema.failure} back={backHome(workspace)} withHeader />;
  }
  const { object } = schema.data;
  // The record page reads the record by object id (see RecordView), so the key matches here.
  const record = await fetchRead(
    orpc.records.get.queryOptions({ input: { object: object.id, recordId, workspace } }),
  );
  if (record.kind === "unavailable") {
    return (
      <FailureState
        failure={record.failure}
        back={{
          href: objectHref(workspace, slug),
          label: `All ${object.labelPlural.toLowerCase()}`,
        }}
        withHeader
      />
    );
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
