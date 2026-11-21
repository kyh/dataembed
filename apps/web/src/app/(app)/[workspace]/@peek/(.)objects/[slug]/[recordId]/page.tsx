import type { Metadata } from "next";
import { Suspense } from "react";

import { RecordRoute } from "@/app/(app)/[workspace]/_components/record-route";
import { RecordViewSkeleton } from "@/app/(app)/[workspace]/_components/record-view";

export const metadata: Metadata = {
  title: "Record",
};

/** A record link followed within the workspace: the record in a sheet over the page it was on. */
const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => (
  <Suspense fallback={<RecordViewSkeleton frame="peek" />}>
    <RecordRoute frame="peek" params={params} />
  </Suspense>
);

export default Page;
