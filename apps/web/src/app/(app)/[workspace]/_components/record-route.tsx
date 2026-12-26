import { objectHref, recordHref } from "@repo/contract/workspace/workspace-paths";

import { requireMember } from "#/auth/require-member.ts";
import { backHome, FailureState } from "#/components/app/error-state.tsx";
import { fetchRead, HydrateClient, orpc, prefetch, prefetchLayoutSettled } from "#/orpc/server.tsx";

import type { RecordVariant } from "./record-body.tsx";
import { RecordBody } from "./record-body.tsx";

/**
 * A record's route, as its page and its sheet render it, behind their own Suspense: URL data and
 * per-viewer records stream in. An unknown or unreadable object or record renders its failure
 * here, on the server.
 */
export const RecordRoute = async ({
  params,
  variant,
}: {
  params: Promise<{ recordId: string; slug: string; workspace: string }>;
  variant: RecordVariant;
}) => {
  const { recordId, slug, workspace } = await params;
  await requireMember(workspace, recordHref(workspace, slug, recordId));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));

  const [detail] = await Promise.all([
    fetchRead(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchLayoutSettled({ object: slug, surface: "record", workspace }),
  ]);

  const withHeader = variant === "page";

  if (detail.kind === "unavailable") {
    return (
      <FailureState failure={detail.failure} back={backHome(workspace)} withHeader={withHeader} />
    );
  }

  const { object } = detail.data;

  const record = await fetchRead(
    orpc.records.get.queryOptions({ input: { object: object.id, recordId, workspace } }),
  );

  if (record.kind === "unavailable") {
    return (
      <FailureState
        failure={record.failure}
        back={{
          href: objectHref(workspace, slug),
          label: `All ${object.labelPlural.toLowerCase()}`,
        }}
        withHeader={withHeader}
      />
    );
  }

  return (
    <HydrateClient>
      <RecordBody variant={variant} slug={slug} recordId={recordId} />
    </HydrateClient>
  );
};
