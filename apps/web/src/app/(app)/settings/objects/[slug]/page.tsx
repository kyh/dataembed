import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@repo/ui/components/skeleton";

import { requireUser } from "@/auth/require-user";
import { ObjectSettings } from "@/components/objects/object-settings";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

export const metadata: Metadata = {
  title: "Object settings",
};

interface PageProps {
  params: Promise<{ slug: string }>;
}

const Gated = async ({ params }: PageProps) => {
  const { slug } = await params;
  await requireUser(`/settings/objects/${slug}`);
  prefetch(orpc.objects.get.queryOptions({ input: { object: slug } }));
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
