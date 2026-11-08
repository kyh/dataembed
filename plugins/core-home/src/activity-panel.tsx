"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";

import type { RecordActivityKind } from "@repo/contract/activity/activity-schema";
import { recordHref } from "@repo/contract/record/record-schema";
import { Link, TimeAgo, useHost } from "@repo/plugin-sdk/app";

const EVENT_VERBS: Record<RecordActivityKind, string> = {
  comment: "commented on",
  record_created: "created",
  record_deleted: "deleted",
  record_updated: "updated",
};

/**
 * The workspace's latest record activity (`records.activity`, its own read: record writes refresh
 * it, not the workspace summary), each opening its record while it still has one. The home page
 * prefetches it.
 */
export const ActivityPanel = () => {
  const { orpc, slug } = useHost();
  const { activity } = useSuspenseQuery(
    orpc.records.activity.queryOptions({ input: { workspace: slug } }),
  ).data;
  const { objects } = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace: slug } }),
  ).data;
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
          object !== undefined && object.primaryKey !== null && event.kind !== "record_deleted";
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
              <Icon name={object?.icon} className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {canOpen ? (
                <Link
                  href={recordHref(slug, object.slug, event.recordId)}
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
