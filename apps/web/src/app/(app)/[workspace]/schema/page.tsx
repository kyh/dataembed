import type { Metadata } from "next";
import { Suspense } from "react";
import { schemaHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { HydrateClient, orpc, prefetch } from "@/orpc/server";

import { SchemaSkeleton, SchemaView } from "./_components/schema-view";

export const metadata: Metadata = {
  title: "Schema",
};

const Gated = async ({ params }: Pick<PageProps<"/[workspace]/schema">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, schemaHref(workspace));
  prefetch(orpc.objects.diagram.queryOptions({ input: { workspace } }));

  return (
    <HydrateClient>
      <SchemaView />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/schema">) => (
  <Suspense fallback={<SchemaSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
