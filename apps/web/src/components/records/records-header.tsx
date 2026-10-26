"use client";

import { LockIcon, PlusIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { AppIcon } from "@/components/app/app-icon";
import { PageHeader } from "@/components/app/page-header";
import { ReloadButton } from "@/components/app/reload-button";
import { routeErrorKind } from "@/components/app/route-error-kind";
import { formatCount } from "@/lib/format";

/** "1,204", "~1,204" (an estimate) or "10,000+" (a capped count under a filter). */
export const countLabel = (
  total: { count: number; exact: boolean } | null,
  filtered: boolean,
): string | null => {
  if (!total) {
    return null;
  }
  if (total.exact) {
    return formatCount(total.count);
  }
  return filtered ? `${formatCount(total.count)}+` : `~${formatCount(total.count)}`;
};

/** Why an object's records can't be edited here, or null when they can. */
export const readOnlyReason = (object: CrmObject): string | null => {
  if (object.primaryKey === null) {
    return "This table has no primary key, so its records can't be opened or edited.";
  }
  if (!object.canUpdate && !object.canInsert) {
    return "Its data source is connected read-only. Fields you add here (like AI fields) still work.";
  }
  return null;
};

interface RecordsHeaderProps {
  adding: boolean;
  count: string | null;
  object: CrmObject;
  objectActions: PluginActionInfo[];
  /** Null when records can't be added. */
  onAddRecord: (() => void) | null;
  onRunAction: (action: PluginActionInfo) => void;
}

/** The records page header: the object, its record count, plugin actions and "Add". */
export const RecordsHeader = ({
  adding,
  count,
  object,
  objectActions,
  onAddRecord,
  onRunAction,
}: RecordsHeaderProps) => {
  const readOnly = readOnlyReason(object);
  return (
    <PageHeader
      icon={<AppIcon name={object.icon} />}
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
              <AppIcon name={action.icon} />
              <span className="hidden sm:inline">{action.title}</span>
            </Button>
          ))}
          {onAddRecord ? (
            <Button size="sm" loading={adding} onClick={onAddRecord}>
              <PlusIcon />
              <span className="hidden sm:inline">Add {object.labelSingular.toLowerCase()}</span>
            </Button>
          ) : null}
        </>
      }
    />
  );
};

interface RecordsEmptyStateProps {
  error: Error | null;
  filtered: boolean;
  object: CrmObject;
  onClearFilters: () => void;
}

/**
 * What the grid shows with no rows: the load error (a Reload button for a stale tab), "no
 * matches", or "nothing yet".
 */
export const RecordsEmptyState = ({
  error,
  filtered,
  object,
  onClearFilters,
}: RecordsEmptyStateProps) => {
  if (error) {
    // A tab showing another workspace than the one signed in to now: reloading is the fix.
    return routeErrorKind(error) === "stale" ? (
      <div className="flex flex-col items-center gap-2">
        <span>This tab is out of date.</span>
        <ReloadButton size="xs" />
      </div>
    ) : (
      <span className="text-destructive">{error.message}</span>
    );
  }
  const plural = object.labelPlural.toLowerCase();
  return (
    <div className="flex flex-col items-center gap-2">
      <span>{filtered ? `No ${plural} match this view.` : `No ${plural} yet.`}</span>
      {filtered ? (
        <Button variant="outline" size="xs" onClick={onClearFilters}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
};
