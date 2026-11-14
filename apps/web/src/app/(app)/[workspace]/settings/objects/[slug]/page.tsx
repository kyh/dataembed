import type { Metadata } from "next";
import { objectSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "@/auth/require-member";
import { FailureState } from "@/components/app/error-state";
import { ObjectSettings } from "@/components/objects/object-settings";
import { titleFromRead } from "@/lib/page-metadata";
import { fetchQuery, fetchRead, HydrateClient, orpc } from "@/orpc/server";

export const generateMetadata = async ({
  params,
}: PageProps<"/[workspace]/settings/objects/[slug]">): Promise<Metadata> => {
  const { slug, workspace } = await params;
  return titleFromRead(
    () => fetchQuery(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    ({ object }) => `${object.labelPlural} settings`,
    "Object settings",
  );
};

const Page = async ({ params }: PageProps<"/[workspace]/settings/objects/[slug]">) => {
  const { slug, workspace } = await params;
  await requireMember(workspace, objectSettingsHref(workspace, slug));
  const schema = await fetchRead(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );
  if (schema.kind === "unavailable") {
    return (
      <FailureState
        failure={schema.failure}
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
