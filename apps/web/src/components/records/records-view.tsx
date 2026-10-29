"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { PageHeader } from "@/components/app/page-header";
import { orpc } from "@/orpc/client";

import { ObjectRecords } from "./object-records";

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

/**
 * The records page of one object: picks the view from `?view=` (else the first), and renders
 * the grid for it. Switching views replaces the URL so a view can be linked to.
 */
export const RecordsView = ({ slug }: { slug: string }) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Above the grid, which remounts per view: "New view" switches to the view, then renames it.
  const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
  // Both are prefetched by the page; its Suspense fallback is the skeleton, an unknown slug
  // reaches the (app) error boundary.
  const schema = useSuspenseQuery(orpc.objects.get.queryOptions({ input: { object: slug } }));
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} }));

  const objectsById = useMemo(() => {
    const map = new Map<string, CrmObject>(
      objects.data.objects.map((object) => [object.id, object]),
    );
    map.set(schema.data.object.id, schema.data.object);
    return map;
  }, [objects.data, schema.data]);

  const selectView = useCallback(
    (viewId: string) => router.replace(`${pathname}?view=${viewId}`, { scroll: false }),
    [pathname, router],
  );

  const views = schema.data.views.toSorted((a, b) => a.position - b.position);
  const requested = searchParams.get("view");
  const view = views.find((candidate) => candidate.id === requested) ?? views[0] ?? null;

  return (
    <ObjectRecords
      key={view?.id ?? "no-view"}
      schema={schema.data}
      view={view}
      objectsById={objectsById}
      onSelectView={selectView}
      renamingViewId={renamingViewId}
      onRenamingViewChange={setRenamingViewId}
    />
  );
};
