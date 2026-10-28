import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";

import { requireUser } from "@/auth/require-user";
import { RecordsViewSkeleton } from "@/components/records/records-view";
import { orpc } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Objects",
};

// `/objects` has no page of its own: it opens the workspace's first object, or home when there
// is none yet.
const Gated = async () => {
  await requireUser("/objects");
  const { objects } = await orpc.objects.list.call({});
  const [first] = objects;
  redirect(first ? `/objects/${first.slug}` : "/home");
};

const Page = () => (
  <Suspense fallback={<RecordsViewSkeleton />}>
    <Gated />
  </Suspense>
);

export default Page;
