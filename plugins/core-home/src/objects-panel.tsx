"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { pluralNoun } from "@repo/contract/text";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost, useObjects } from "@repo/plugin-sdk/app";
import { Icon } from "@repo/ui/components/icon";
import { TileIcon, tileVariants } from "@repo/ui/components/tile";
import { ArrowRightIcon } from "lucide-react";

const objectSubtitle = (object: CrmObject) =>
  object.approxRecords === null
    ? "Connected database"
    : `${countLabel({ count: object.approxRecords, kind: "estimate" })} ${pluralNoun(object.approxRecords, "record")}`;

const NoObjects = ({ href, text }: { href: string; text: string }) => (
  <Link
    href={href}
    className={tileVariants({
      className: "items-center justify-between gap-3 px-4 py-3 text-sm text-muted-foreground",
    })}
  >
    {text}
    <ArrowRightIcon className="size-4 shrink-0 transition-transform group-hover/tile:translate-x-0.5" />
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
          className={tileVariants({ className: "items-center gap-3 px-3 py-2.5" })}
        >
          <TileIcon className="text-foreground">
            <Icon name={object.icon} />
          </TileIcon>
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
