import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { Suspense } from "react";

import { requireMember } from "#/auth/require-member.ts";
import { backHome, FailureState } from "#/components/app/error-state.tsx";
import { titleFromRead } from "#/lib/page-metadata.ts";
import { fetchQuery, fetchRead, HydrateClient, orpc, prefetch } from "#/orpc/server.tsx";

import { ObjectPage, ObjectPageSkeleton } from "./_components/object-page.tsx";

export const generateMetadata = async ({ params }: PageProps<"/[workspace]/objects/[slug]">) => {
  const { slug, workspace } = await params;

  return await titleFromRead(
    async () =>
      await fetchQuery(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    ({ object }) => object.labelPlural,
    "Records",
  );
};

const ObjectContent = async ({
  params,
}: Pick<PageProps<"/[workspace]/objects/[slug]">, "params">) => {
  const { slug, workspace } = await params;
  await requireMember(workspace, objectHref(workspace, slug));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));

  const detail = await fetchRead(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );

  if (detail.kind === "unavailable") {
    return <FailureState failure={detail.failure} back={backHome(workspace)} withHeader />;
  }

  return (
    <HydrateClient>
      <ObjectPage slug={slug} />
    </HydrateClient>
  );
};

const Page = ({ params }: PageProps<"/[workspace]/objects/[slug]">) => (
  <Suspense fallback={<ObjectPageSkeleton />}>
    <ObjectContent params={params} />
  </Suspense>
);

export default Page;
