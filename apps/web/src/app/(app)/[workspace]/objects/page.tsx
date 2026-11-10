import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { isListed } from "@repo/contract/object/object-schema";
import { objectHref, workspacePath } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { fetchQuery, orpc } from "@/orpc/server";
import { RecordsViewSkeleton } from "@/components/records/records-view";

export const metadata: Metadata = {
  title: "Objects",
};

// `/<workspace>/objects` has no page of its own: it opens the workspace's first object the
// sidebar lists, or its home when there is none.
const Gated = async ({ params }: Pick<PageProps<"/[workspace]/objects">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, workspacePath(workspace, "/objects"));
  const { objects } = await fetchQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const first = objects.find(isListed);
  redirect(first ? objectHref(workspace, first.slug) : workspacePath(workspace));
};

const Page = ({ params }: PageProps<"/[workspace]/objects">) => (
  <Suspense fallback={<RecordsViewSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
