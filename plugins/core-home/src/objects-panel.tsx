"use client";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { countLabel } from "@repo/contract/record/record-schema";
import { pluralNoun } from "@repo/contract/text";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { Link, useHost, useObjects } from "@repo/plugin-sdk/app";
import { Icon } from "@repo/ui/components/icon";
import { tileVariants } from "@repo/ui/components/tile";
import { ArrowRightIcon } from "lucide-react";

const ObjectCount = ({ object }: { object: CrmObject }) =>
  object.approxRecords === null ? (
    <span className="text-(length:--ui-text) text-muted-foreground">Connected database</span>
  ) : (
    <span className="flex items-baseline gap-1.5">
      <span className="text-xl leading-7 font-[600] tracking-[-0.02em] tabular-nums">
        {countLabel({ count: object.approxRecords, kind: "estimate" })}
      </span>
      <span className="text-xs text-subtle-foreground">
        {pluralNoun(object.approxRecords, "record")}
      </span>
    </span>
  );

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
    <div className="overflow-hidden rounded-card border bg-fill-hover">
      <div className="-me-px -mb-px flex flex-wrap">
        {listed.map((object) => (
          <Link
            key={object.id}
            href={objectHref(slug, object.slug)}
            className="group/stat flex min-w-44 flex-1 flex-col gap-1.5 border-e border-b px-4 py-3 outline-none transition-colors duration-150 hover:bg-fill-hover focus-visible:bg-fill-hover"
          >
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Icon name={object.icon} className="size-3.5 shrink-0 text-subtle-foreground" />
              <span className="truncate">{object.labelPlural}</span>
              <ArrowRightIcon className="ms-auto size-3.5 shrink-0 text-subtle-foreground opacity-0 transition-opacity duration-150 group-hover/stat:opacity-100 group-focus-visible/stat:opacity-100" />
            </span>
            <ObjectCount object={object} />
          </Link>
        ))}
      </div>
    </div>
  );
};
