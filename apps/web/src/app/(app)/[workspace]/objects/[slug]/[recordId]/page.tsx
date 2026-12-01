import { recordTitle } from "@repo/contract/record/record-title";
import { valueText } from "@repo/contract/value/value-text";
import { Suspense } from "react";

import { RecordBodySkeleton } from "#/app/(app)/[workspace]/_components/record-body.tsx";
import { RecordRoute } from "#/app/(app)/[workspace]/_components/record-route.tsx";
import { titleFromRead } from "#/lib/page-metadata.ts";
import { fetchQuery, orpc } from "#/orpc/server.tsx";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => {
  const { recordId, slug, workspace } = await params;

  return await titleFromRead(
    async () => {
      const detail = await fetchQuery(
        orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
      );

      const { record } = await fetchQuery(
        orpc.records.get.queryOptions({ input: { object: detail.object.id, recordId, workspace } }),
      );

      return { record, detail };
    },
    ({ record, detail }) =>
      recordTitle(detail.object, detail.fields, record.values, (_label, value) => valueText(value)),
    "Record",
  );
};

/** Reached by a link from within the workspace, the record shows in a sheet instead (`@modal`). */
const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => (
  <Suspense fallback={<RecordBodySkeleton variant="page" />}>
    <RecordRoute params={params} variant="page" />
  </Suspense>
);

export default Page;
