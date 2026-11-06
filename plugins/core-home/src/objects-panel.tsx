"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { formatCount } from "@repo/contract/text";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost } from "@repo/plugin-sdk/app";

/** How big an object is, or, while its size isn't known, where its records live. */
const objectSubtitle = (object: CrmObject): string => {
  if (object.approxRows !== null) {
    return `~${formatCount(object.approxRows)} records`;
  }
  return object.origin === "managed" ? "Workspace database" : "Connected database";
};

/** The workspace's objects at a glance, in the workspace's order, each opening its records. */
export const ObjectsPanel = () => {
  const { orpc, slug } = useHost();
  const { objects } = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} })).data;
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {objects.map((object) => (
        <Link
          key={object.id}
          href={objectHref(slug, object.slug)}
          className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5 outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex size-8 items-center justify-center rounded-md bg-muted">
            <Icon name={object.icon} className="size-4" />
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
  );
};
