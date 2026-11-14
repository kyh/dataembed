import { objectHref, recordHref } from "@repo/contract/workspace/workspace-paths";
import { requireMember } from "@/auth/require-member";
import { backHome, FailureState } from "@/components/app/error-state";
import { fetchRead, HydrateClient, orpc, prefetch, prefetchLayoutSettled } from "@/orpc/server";

import type { RecordFrame } from "./record-view";
import { RecordView } from "./record-view";

/**
 * A record's route, as its page and the peek render it, behind their own Suspense: URL data and
 * per-viewer records stream in. An unknown or unreadable object or record renders its failure
 * here, on the server.
 */
export const RecordRoute = async ({
  frame,
  params,
}: {
  frame: RecordFrame;
  params: Promise<{ recordId: string; slug: string; workspace: string }>;
}) => {
  const { recordId, slug, workspace } = await params;
  await requireMember(workspace, recordHref(workspace, slug, recordId));
  prefetch(orpc.objects.list.queryOptions({ input: { workspace } }));
  // The layout (keyed by the URL's slug, as the page reads it) settles with the object, so the
  // server renders the sections exactly as the hydrated page does.
  const [schema] = await Promise.all([
    fetchRead(orpc.objects.get.queryOptions({ input: { object: slug, workspace } })),
    prefetchLayoutSettled({ object: slug, surface: "record", workspace }),
  ]);
  const withHeader = frame === "page";
  if (schema.kind === "unavailable") {
    return (
      <FailureState failure={schema.failure} back={backHome(workspace)} withHeader={withHeader} />
    );
  }
  const { object } = schema.data;
  // The record page reads the record by object id (see RecordView), so the key matches here.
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
      <RecordView frame={frame} slug={slug} recordId={recordId} />
    </HydrateClient>
  );
};
