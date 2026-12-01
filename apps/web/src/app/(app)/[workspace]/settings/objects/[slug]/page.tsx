import { objectSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "#/auth/require-member.ts";
import { FailureState } from "#/components/app/error-state.tsx";
import { titleFromRead } from "#/lib/page-metadata.ts";
import { fetchQuery, fetchRead, HydrateClient, orpc } from "#/orpc/server.tsx";

import { ObjectSettings } from "../_components/object-settings.tsx";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/settings/objects/[slug]">) => {
  const { slug, workspace } = await params;

  return await titleFromRead(
    async () =>
      await fetchQuery(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    ({ object }) => `${object.labelPlural} settings`,
    "Object settings",
  );
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/objects/[slug]">) => {
  const { slug, workspace } = await params;
  await requireMember(workspace, objectSettingsHref(workspace, slug));

  const detail = await fetchRead(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );

  if (detail.kind === "unavailable") {
    return (
      <FailureState
        failure={detail.failure}
        back={{ href: settingsHref(workspace, "objects"), label: "All objects" }}
        withHeader={false}
      />
    );
  }

  return (
    <HydrateClient>
      <ObjectSettings slug={slug} />
    </HydrateClient>
  );
};

export default Page;
