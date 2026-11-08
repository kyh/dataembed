"use client";

import type { ReactNode } from "react";
import { LockIcon, PlusIcon, UploadIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { ViewHeaderProps as ViewTypeHeaderProps } from "@repo/plugin-sdk/contributions/view-types";
import { PageHeader } from "@/components/app/page-header";

/** Why an object's records can't be edited here, or null when they can. */
const readOnlyReason = (object: CrmObject): string | null => {
  if (object.primaryKey === null) {
    return "This table has no primary key, so its records can't be opened or edited.";
  }
  if (!object.canUpdate && !object.canInsert) {
    return "Its data source is connected read-only. Fields you add here (like AI fields) still work.";
  }
  return null;
};

export interface ViewHeaderProps extends ViewTypeHeaderProps {
  object: CrmObject;
  objectActions: PluginActionInfo[];
  /** Opens the CSV import; null when records can't be added to the object's table. */
  onImport: (() => void) | null;
  onRunAction: (action: PluginActionInfo) => void;
  /** The row of the object's views under the header. */
  switcher: ReactNode;
}

/**
 * A records page's header: the object, the count its view type gives, plugin actions, Import and
 * the view type's "Add"; under it, the object's views.
 */
export const ViewHeader = ({
  add,
  count,
  object,
  objectActions,
  onImport,
  onRunAction,
  switcher,
}: ViewHeaderProps) => {
  const readOnly = readOnlyReason(object);
  return (
    <>
      <PageHeader
        icon={<Icon name={object.icon} />}
        title={
          <span className="flex items-center gap-2">
            {object.labelPlural}
            {count ? (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
                {count}
              </span>
            ) : null}
            {readOnly ? (
              <Tooltip>
                <TooltipTrigger className="flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-normal text-muted-foreground">
                  <LockIcon className="size-3" />
                  Read-only
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">{readOnly}</TooltipContent>
              </Tooltip>
            ) : null}
          </span>
        }
        actions={
          <>
            {objectActions.map((action) => (
              <Button
                key={`${action.pluginId}:${action.id}`}
                variant="outline"
                size="sm"
                onClick={() => onRunAction(action)}
              >
                <Icon name={action.icon} />
                <span className="hidden sm:inline">{action.title}</span>
              </Button>
            ))}
            {onImport ? (
              <Button variant="outline" size="sm" onClick={onImport}>
                <UploadIcon />
                <span className="hidden sm:inline">Import</span>
              </Button>
            ) : null}
            {add ? (
              <Button size="sm" loading={add.pending} onClick={() => add.onClick()}>
                <PlusIcon />
                <span className="hidden sm:inline">Add {object.labelSingular.toLowerCase()}</span>
              </Button>
            ) : null}
          </>
        }
      />
      <div className="flex shrink-0 items-center border-b px-4 py-1.5">{switcher}</div>
    </>
  );
};
