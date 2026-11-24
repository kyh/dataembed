"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { pluralNoun } from "@repo/contract/text";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost, useObjects } from "@repo/plugin-sdk/app";
import { Icon } from "@repo/ui/components/icon";
import { ArrowRightIcon } from "lucide-react";

const objectSubtitle = (object: CrmObject) =>
  object.approxRecords === null
    ? "Connected database"
    : `${countLabel({ count: object.approxRecords, kind: "estimate" })} ${pluralNoun(object.approxRecords, "record")}`;

const NoObjects = ({ href, text }: { href: string; text: string }) => (
  <Link
    href={href}
    className="group flex items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground outline-none transition-colors hover:bg-border focus-visible:ring-2 focus-visible:ring-ring/50"
  >
    {text}
    <ArrowRightIcon className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" />
  </Link>
);

export const ObjectsPanel = () => {
  const { slug } = useHost();
  const objects = useObjects();
  const listed = objects.filter(isListed);

  if (objects.length === 0) {
    return (
      <NoObjects
        href={settingsHref(slug, "data-sources")}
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
          className="flex items-center gap-3 rounded-xl bg-muted px-3 py-2.5 outline-none transition-colors hover:bg-border focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex size-8 items-center justify-center rounded-md bg-card">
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
