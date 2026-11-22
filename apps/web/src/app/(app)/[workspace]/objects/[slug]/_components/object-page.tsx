"use client";

import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { VIEW_PARAM, viewHref } from "@repo/contract/workspace/workspace-paths";
import { PageHeader } from "@/components/app/page-header";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import { ObjectView } from "@/components/records/view-host";

export const RecordsViewSkeleton = () => (
  <>
    <PageHeader title={<Skeleton className="h-4 w-32" />} />
    <div className="flex items-center gap-2 border-b px-4 py-2">
      <Skeleton className="h-6 w-24" />
      <Skeleton className="h-6 w-20" />
    </div>
    <div className="flex flex-col gap-2 p-4">
      <Skeleton className="h-8 w-80" />
      <Skeleton className="h-96 w-full" />
    </div>
  </>
);

export const RecordsView = ({ slug }: { slug: string }) => {
  const searchParams = useSearchParams();
  const workspace = useWorkspaceSlug();

  const selectView = useCallback(
    (viewId: string) => window.history.replaceState(null, "", viewHref(workspace, slug, viewId)),
    [slug, workspace],
  );

  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);

  const detail = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );

  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));

  const objectsById = useMemo(() => {
    const map = new Map<string, CrmObject>(
      objects.data.objects.map((object) => [object.id, object]),
    );

    map.set(detail.data.object.id, detail.data.object);

    return map;
  }, [objects.data, detail.data]);

  const views = useMemo(
    () => detail.data.views.toSorted((a, b) => a.position - b.position),
    [detail.data.views],
  );

  const requested = searchParams.get(VIEW_PARAM);
  const view = views.find((candidate) => candidate.id === requested) ?? views[0] ?? null;

  if (!view) {
    return (
      <>
        <PageHeader title={detail.data.object.labelPlural} />
        <p className="p-4 text-sm text-muted-foreground">This object has no view you can see.</p>
      </>
    );
  }

  return (
    <ObjectView
      key={`${view.id}:${view.type}`}
      detail={detail.data}
      view={view}
      views={views}
      objectsById={objectsById}
      onSelectView={selectView}
      renamingViewId={renamingViewId}
      onRenamingViewChange={setRenamingViewId}
    />
  );
};
