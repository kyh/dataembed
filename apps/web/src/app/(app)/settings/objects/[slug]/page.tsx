import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { NotFoundState } from "@/components/app/error-state";
import { ObjectSettings } from "@/components/objects/object-settings";
import {
  fetchOrMissing,
  HydrateClient,
  orpc,
  prefetchSettled,
  TabWorkspaceGate,
} from "@/orpc/server";

export const metadata: Metadata = {
  title: "Object settings",
};

interface PageProps {
  params: Promise<{ slug: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { slug } = await params;
  await requireUser(`/settings/objects/${slug}`);
  // workspace.get settles first: the admin-only controls render from it (useIsWorkspaceAdmin).
  const [schema] = await Promise.all([
    fetchOrMissing(orpc.objects.get.queryOptions({ input: { object: slug } })),
    prefetchSettled(orpc.workspace.get.queryOptions({ input: {} })),
  ]);
  if (schema.missing !== undefined) {
    return (
      <>
        <TabWorkspaceGate />
        <NotFoundState message={schema.missing} withHeader={false} />
      </>
    );
  }
  return (
    <HydrateClient>
      <ObjectSettings slug={slug} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps) => (
  <Suspense fallback={<Skeleton className="m-8 h-40" />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
