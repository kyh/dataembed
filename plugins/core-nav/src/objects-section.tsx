"use client";

import { Icon } from "@repo/ui/components/icon";

import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useObjects } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import type { ObjectsOptions } from "./manifest";
import { SectionLabel } from "./section-label";
import { visibleObjects } from "./visible-objects";

export const ObjectsSection = ({ options }: PanelProps<"shell.sidebar", ObjectsOptions>) => {
  const { slug } = useHost();
  const objects = useObjects();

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
