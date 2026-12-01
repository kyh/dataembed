import type { Metadata } from "next";
import { Suspense } from "react";

import { RecordBodySkeleton } from "#/app/(app)/[workspace]/_components/record-body.tsx";
import { RecordRoute } from "#/app/(app)/[workspace]/_components/record-route.tsx";

export const metadata: Metadata = {
  title: "Record",
};

export const instant = false;

/** A record link followed within the workspace: the record in a sheet over the page it was on. */
const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]/[recordId]">) => (
  <Suspense fallback={<RecordBodySkeleton variant="sheet" />}>
    <RecordRoute params={params} variant="sheet" />
  </Suspense>
);

export default Page;
