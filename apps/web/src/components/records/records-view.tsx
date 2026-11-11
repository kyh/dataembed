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

import { ObjectView } from "./object-view";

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
  // Only this page reads the view param, so the history API asks nothing of the server.
  const selectView = useCallback(
    (viewId: string) => window.history.replaceState(null, "", viewHref(workspace, slug, viewId)),
    [slug, workspace],
  );
  // Above the view, which remounts per view: "New view" switches to the view, then renames it.
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  const schema = useSuspenseQuery(
    orpc.objects.get.queryOptions({ input: { object: slug, workspace } }),
  );
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));

  const objectsById = useMemo(() => {
    const map = new Map<string, CrmObject>(
      objects.data.objects.map((object) => [object.id, object]),
    );
    map.set(schema.data.object.id, schema.data.object);
    return map;
  }, [objects.data, schema.data]);

  // The server lists them in order; sorting keeps it after a cached view's position changed.
  const views = useMemo(
    () => schema.data.views.toSorted((a, b) => a.position - b.position),
    [schema.data.views],
  );
  const requested = searchParams.get(VIEW_PARAM);
  const view = views.find((candidate) => candidate.id === requested) ?? views[0] ?? null;

  if (!view) {
    return (
      <>
        <PageHeader title={schema.data.object.labelPlural} />
        <p className="p-4 text-sm text-muted-foreground">This object has no view you can see.</p>
      </>
    );
  }
  return (
    <ObjectView
      key={`${view.id}:${view.type}`}
      schema={schema.data}
      view={view}
      views={views}
      objectsById={objectsById}
      onSelectView={selectView}
      renamingViewId={renamingViewId}
      onRenamingViewChange={setRenamingViewId}
    />
  );
};
