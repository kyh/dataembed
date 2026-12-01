import { schemaHref } from "@repo/contract/workspace/workspace-paths";
import type { Metadata } from "next";
import { Suspense } from "react";

import { requireMember } from "#/auth/require-member.ts";
import { HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";

import { SchemaDiagram, SchemaSkeleton } from "./_components/schema-diagram.tsx";

export const metadata: Metadata = {
  title: "Schema",
};

const Gated = async ({ params }: Pick<PageProps<"/[workspace]/schema">, "params">) => {
  const { workspace } = await params;
  await requireMember(workspace, schemaHref(workspace));
  prefetch(orpc.objects.diagram.queryOptions({ input: { workspace } }));

  return (
    <HydrateClient>
      <SchemaDiagram />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/schema">) => (
  <Suspense fallback={<SchemaSkeleton />}>
    <Gated params={params} />
  </Suspense>
);

export default Page;
