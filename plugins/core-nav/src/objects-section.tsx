"use client";

import { useSuspenseQuery } from "@tanstack/react-query";
import { Icon } from "@repo/ui/components/icon";

import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import type { ObjectsOptions } from "./manifest";
import { SectionLabel } from "./section-label";
import { visibleObjects } from "./visible-objects";

/**
 * A link per object, in the workspace's order, but those the options leave out. It renders inside
 * the layout's snapshot of `objects.list` and `workspace.get`, so the server renders it as the
 * hydrated sidebar does.
 */
export const ObjectsSection = ({ options }: PanelProps<"shell.sidebar", ObjectsOptions>) => {
  const { orpc, slug } = useHost();
  const { objects } = useSuspenseQuery(
    orpc.objects.list.queryOptions({ input: { workspace: slug } }),
  ).data;
  return (
    <div className="flex flex-col gap-px">
      <SectionLabel>Objects</SectionLabel>
      {visibleObjects(objects, options.hidden).map((object) => (
        <NavLink key={object.id} href={objectHref(slug, object.slug)} matchPrefix>
          <Icon name={object.icon} />
          <span className="truncate">{object.labelPlural}</span>
        </NavLink>
      ))}
    </div>
  );
};
