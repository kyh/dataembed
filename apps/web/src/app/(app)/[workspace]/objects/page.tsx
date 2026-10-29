import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { objectHref, workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { RecordsViewSkeleton } from "@/components/records/records-view";

export const metadata: Metadata = {
  title: "Objects",
};

interface PageProps {
  params: Promise<{ workspace: string }>;
}

// `/<workspace>/objects` has no page of its own: it opens the workspace's first object, or its
// home when there is none yet.
const Gated = async ({ params }: PageProps) => {
  const { workspace } = await params;
  const orpc = await requireMember(workspace, workspacePath(workspace, "/objects"));
  const { objects } = await orpc.objects.list.call({});
  const [first] = objects;
  redirect(first ? objectHref(workspace, first.slug) : workspacePath(workspace));
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<RecordsViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
