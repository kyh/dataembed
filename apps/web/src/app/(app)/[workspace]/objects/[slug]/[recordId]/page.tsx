import type { Metadata } from "next";
import { Suspense } from "react";

import { valueText } from "@repo/contract/crm/value-text";
import { recordTitle } from "@repo/contract/record/record-title";
import { objectHref, recordHref } from "@repo/contract/workspace/workspace-paths";
import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { RecordView, RecordViewSkeleton } from "@/components/record/record-view";
import { titleFromRead } from "@/lib/page-metadata";
import {
  fetchQuery,
  fetchRead,
  HydrateClient,
  orpc,
  prefetch,
  prefetchLayoutSettled,
} from "@/orpc/server";

// The label as plain text, as the server labels a reference: the page's formatters (an option's
// label, a date in the viewer's zone) are the field types' client bindings.
export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/objects/[slug]/[recordId]">): Promise<Metadata> => {
  const { recordId, slug, workspace } = await params;
  return titleFromRead(
    async () => {
      const schema = await fetchQuery(
        orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
      );
      const { record } = await fetchQuery(
        orpc.records.get.queryOptions({ input: { object: schema.object.id, recordId, workspace } }),
      );
      return { record, schema };
    },
    ({ record, schema }) =>
      recordTitle(schema.object, schema.attributes, record.values, (_label, value) =>
        valueText(value),
      ),
    "Record",
  );
};

// URL data and per-viewer records: everything streams in behind Suspense. An unknown or
// unreadable object or record renders its failure here, on the server.
const Gated = async ({
  params,
}: Pick<PageProps<"/[workspace]/objects/[slug]/[recordId]">, "params">) => {
  const { recordId, slug, workspace } = await params;
  await requireMember(workspace, recordHref(workspace, slug, recordId));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  // The layout (keyed by the URL's slug, as the page reads it) settles with the object, so the
  // server renders the sections exactly as the hydrated page does.
  const [schema] = await Promise.all([
    fetchRead(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchLayoutSettled({ object: slug, surface: "record", workspace }),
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
