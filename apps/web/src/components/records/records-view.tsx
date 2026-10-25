"use client";

import { useCallback, useMemo } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { PageHeader } from "@/components/app/page-header";
import { orpc } from "@/orpc/react";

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

const NotFound = ({ message }: { message: string }) => (
  <>
    <PageHeader title="Not found" />
    <div className="flex flex-col items-center gap-3 p-12 text-center text-sm text-muted-foreground">
      <p>{message}</p>
      <Button variant="outline" size="sm" render={<Link href="/home" />} nativeButton={false}>
        Back to home
      </Button>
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
  const schema = useQuery(orpc.objects.get.queryOptions({ input: { object: slug } }));
  const objects = useQuery(orpc.objects.list.queryOptions());

  const objectsById = useMemo(() => {
    const map = new Map<string, CrmObject>(
      (objects.data?.objects ?? []).map((object) => [object.id, object]),
    );
    if (schema.data) {
      map.set(schema.data.object.id, schema.data.object);
    }
    return map;
  }, [objects.data, schema.data]);

  const selectView = useCallback(
    (viewId: string) => router.replace(`${pathname}?view=${viewId}`, { scroll: false }),
    [pathname, router],
  );

  if (schema.isPending) {
    return <RecordsViewSkeleton />;
  }
  if (schema.isError) {
    return <NotFound message={schema.error.message} />;
  }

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
    />
  );
};
