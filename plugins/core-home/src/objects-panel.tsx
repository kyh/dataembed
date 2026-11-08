"use client";

import { ArrowRightIcon } from "lucide-react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { formatCount } from "@repo/contract/text";
import { objectHref, settingsHref, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost } from "@repo/plugin-sdk/app";

/** How big an object is, or, while its size isn't known, where its records live. */
const objectSubtitle = (object: CrmObject): string =>
  object.approxRows === null ? "Connected database" : `~${formatCount(object.approxRows)} records`;

/** In place of the objects when none is listed: where to get some, or see the hidden ones. */
const NoObjects = ({ href, text }: { href: string; text: string }) => (
  <Link
    href={href}
    className="group flex items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring/50"
  >
    {text}
    <ArrowRightIcon className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
  </Link>
);

/**
 * The workspace's objects at a glance, in the workspace's order, each opening its records; not
 * those an admin hid or whose table is gone. With no tables yet, it points to connecting one.
 */
export const ObjectsPanel = () => {
  const { orpc, slug } = useHost();
  const { objects } = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace: slug } }),
  ).data;
  const listed = objects.filter(isListed);
  if (objects.length === 0) {
    return (
      <NoObjects
        href={workspacePath(slug, "/connect")}
        text="No tables yet: connect your database, or try the sample."
      />
    );
  }
  if (listed.length === 0) {
    return (
      <NoObjects
        href={settingsHref(slug, "objects")}
        text="Every table is hidden or gone from its database. See them in Settings."
      />
    );
  }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {listed.map((object) => (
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
