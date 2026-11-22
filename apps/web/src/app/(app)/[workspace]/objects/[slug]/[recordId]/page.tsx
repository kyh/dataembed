import { Suspense } from "react";

import { valueText } from "@repo/contract/value/value-text";
import { recordTitle } from "@repo/contract/record/record-title";
import { RecordRoute } from "@/app/(app)/[workspace]/_components/record-route";
import { RecordViewSkeleton } from "@/app/(app)/[workspace]/_components/record-view";
import { titleFromRead } from "@/lib/page-metadata";
import { fetchQuery, orpc } from "@/orpc/server";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => {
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

/** Reached by a link from within the workspace, the record shows in the peek instead (`@peek`). */
const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => (
  <Suspense fallback={<RecordViewSkeleton frame="page" />}>
    <RecordRoute frame="page" params={params} />
  </Suspense>
);

export default Page;
