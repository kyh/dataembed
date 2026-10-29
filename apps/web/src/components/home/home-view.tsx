"use client";

import { Suspense } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordEventKind } from "@repo/contract/record/record-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { pluralNoun } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { AppIcon } from "@/components/app/app-icon";
import { PageHeader } from "@/components/app/page-header";
import { TimeAgo } from "@/components/app/time-ago";
import { formatCount } from "@/lib/format";
import { orpc } from "@/orpc/client";

import { GetStarted } from "./get-started";

const EVENT_VERBS: Record<RecordEventKind, string> = {
  comment: "commented on",
  created: "created",
  deleted: "deleted",
  enriched: "enriched",
  updated: "updated",
};

const Section = ({ children, title }: { children: ReactNode; title: string }) => (
  <section className="flex flex-col gap-3">
    <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
    {children}
  </section>
);

const objectSubtitle = (object: CrmObject): string => {
  if (object.approxRows !== null) {
    return `~${formatCount(object.approxRows)} records`;
  }
  return object.origin === "managed" ? "Workspace database" : "Connected database";
};

export const HomeViewSkeleton = () => (
  <>
    <PageHeader title="Home" />
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
    </div>
  </>
);

/**
 * The workspace's latest record activity (`records.activity`, its own read: record writes refresh
 * it, not the workspace summary). The page prefetches it.
 */
const RecentActivity = ({ objects, workspace }: { objects: CrmObject[]; workspace: string }) => {
  const { activity } = useSuspenseQuery(orpc.records.activity.queryOptions({ input: {} })).data;
  const objectsById = new Map(objects.map((object) => [object.id, object]));
  if (activity.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Edits, new records and notes show up here.
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-lg border">
      {activity.map((event) => {
        const object = objectsById.get(event.objectId);
        const canOpen =
          object !== undefined && object.primaryKey !== null && event.kind !== "deleted";
        const label = (
          <>
            <span className="font-medium">{event.actorName}</span>{" "}
            <span className="text-muted-foreground">{EVENT_VERBS[event.kind]}</span>{" "}
            <span className="font-medium">a {event.objectLabel.toLowerCase()}</span>
          </>
        );
        return (
          <li key={event.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
              <AppIcon name={object?.icon} className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {canOpen ? (
                <Link
                  href={recordHref(workspace, object.slug, event.recordId)}
                  className="outline-none hover:underline focus-visible:underline"
                >
                  {label}
                </Link>
              ) : (
                label
              )}
            </span>
            <TimeAgo value={event.createdAt} className="shrink-0 text-xs text-muted-foreground" />
          </li>
        );
      })}
    </ul>
  );
};

/**
 * The workspace home: objects at a glance, getting-started steps and recent record activity.
 * The page prefetches the summary, the objects and the activity; its Suspense fallback is the
 * skeleton.
 */
export const HomeView = () => {
  const summary = useSuspenseQuery(orpc.workspace.get.queryOptions({ input: {} }));
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} }));
  const { dataSourceCount, workspace } = summary.data;

  return (
    <>
      <PageHeader title="Home" />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 md:px-8 md:py-8">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{workspace.name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {formatCount(summary.data.objectCount)} {pluralNoun(summary.data.objectCount, "object")}{" "}
            across {formatCount(dataSourceCount)} {pluralNoun(dataSourceCount, "data source")}
          </p>
        </div>

        <Section title="Objects">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {objects.data.objects.map((object) => (
              <Link
                key={object.id}
                href={objectHref(workspace.slug, object.slug)}
                className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="flex size-8 items-center justify-center rounded-md bg-muted">
                  <AppIcon name={object.icon} className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{object.labelPlural}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {objectSubtitle(object)}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        </Section>

        <Section title="Get started">
          <GetStarted dataSourceCount={dataSourceCount} objects={objects.data.objects} />
        </Section>

        <Section title="Recent activity">
          <Suspense fallback={<Skeleton className="h-28" />}>
            <RecentActivity objects={objects.data.objects} workspace={workspace.slug} />
          </Suspense>
        </Section>
      </div>
    </>
  );
};
