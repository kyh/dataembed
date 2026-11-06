"use client";

import { PlusIcon } from "lucide-react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useMayCall } from "@repo/plugin-sdk/app";
import type { PanelProps } from "@repo/plugin-sdk/contributions/panels";

import type { ObjectsOptions } from "./manifest";
import { SectionLabel } from "./section-label";
import { visibleObjects } from "./visible-objects";

/** Opens the app's "New object" dialog. */
const NewObjectButton = () => {
  const { createObject } = useHost();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="icon-xs" aria-label="New object" onClick={createObject} />
        }
      >
        <PlusIcon />
      </TooltipTrigger>
      <TooltipContent>New object</TooltipContent>
    </Tooltip>
  );
};

/**
 * A link per object, in the workspace's order, but those the options leave out; "New object" for
 * those who may make one. It renders inside the layout's snapshot of `objects.list` and
 * `workspace.get`, so the server renders it as the hydrated sidebar does.
 */
export const ObjectsSection = ({ options }: PanelProps<"shell.sidebar", ObjectsOptions>) => {
  const { orpc, slug } = useHost();
  const mayCreate = useMayCall(["objects", "create"]);
  const { objects } = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} })).data;
  return (
    <div className="flex flex-col gap-px">
      <SectionLabel action={mayCreate ? <NewObjectButton /> : null}>Objects</SectionLabel>
      {visibleObjects(objects, options.hidden).map((object) => (
        <NavLink key={object.id} href={objectHref(slug, object.slug)} matchPrefix>
          <Icon name={object.icon} />
          <span className="truncate">{object.labelPlural}</span>
        </NavLink>
      ))}
    </div>
  );
};
