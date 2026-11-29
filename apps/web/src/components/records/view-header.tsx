"use client";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { CrmObject, WriteRefusal } from "@repo/contract/object/object-schema";
import { recordWriteSchema, writeRefusalOf } from "@repo/contract/object/object-schema";
import {
  dataSourceSettingsHref,
  objectSettingsHref,
} from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import type { ViewHeaderProps as ViewTypeHeaderProps } from "@repo/plugin-sdk/contributions/view-types";
import { Button, buttonVariants } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { hasContent } from "@repo/ui/lib/has-content";
import {
  DicesIcon,
  EllipsisIcon,
  KeyRoundIcon,
  LockIcon,
  PlusIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/app/page-header";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

interface FixLink {
  href: `/${string}`;
  label: string;
}

const ReadOnlyBadge = ({ object }: { object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const mayChangeAccess = useMayCall(["dataSources", "updateConnection"]);
  const maySync = useMayCall(["dataSources", "sync"]);
  const refusal = writeRefusalOf(object.writeAccess);

  if (
    refusal === null ||
    recordWriteSchema.options.some((write) => object.writeAccess[write].allowed)
  ) {
    return null;
  }

  const sourceSettings = dataSourceSettingsHref(workspace, object.dataSourceId);

  const fixOf = ({ reason }: WriteRefusal) => {
    switch (reason) {
      case "source_read_only": {
        return (
          mayChangeAccess ? { href: sourceSettings, label: "Change access" } : null
        ) satisfies FixLink | null;
      }

      case "not_permitted":
      case "table_missing": {
        return (
          maySync ? { href: sourceSettings, label: "Data source settings" } : null
        ) satisfies FixLink | null;
      }

      case "no_key":
      case "read_scope":
      case "relation_read_only": {
        return null;
      }

      default: {
        return reason satisfies never;
      }
    }
  };

  const fix = fixOf(refusal);

  return (
    <Popover>
      <PopoverTrigger className="flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-normal text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
        <LockIcon className="size-3" aria-hidden="true" />
        Read-only
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2 text-sm">
        <p>{refusal.message}</p>
        {fix ? (
          <Link href={fix.href} className="font-medium hover:underline">
            {fix.label}
          </Link>
        ) : null}
      </PopoverContent>
    </Popover>
  );
};

const SetKeyLink = ({ object }: { object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const maySetKey = useMayCall(["objects", "setKey"]);

  return object.keyColumns === null && maySetKey ? (
    <Link
      href={objectSettingsHref(workspace, object.slug)}
      className={buttonVariants({ size: "sm", variant: "outline" })}
    >
      <KeyRoundIcon />
      <span className="max-sm:sr-only">Set key</span>
    </Link>
  ) : null;
};

export interface ViewHeaderProps extends ViewTypeHeaderProps {
  object: CrmObject;
  objectActions: PluginActionSummary[];
  /** Opens the CSV import; null when records can't be added to the object's table. */
  onImport: (() => void) | null;
  onRunAction: (action: PluginActionSummary) => void;
  /** Opens Seed test records; null when the viewer may not, or records can't be added. */
  onSeed: (() => void) | null;
  /** The object's views, in a row of their own under the title. */
  views?: ReactNode;
}

const VIEWS_ROW =
  "flex h-10 shrink-0 items-center border-b px-5 max-md:px-3 [&_[role=tablist]]:gap-1";

const MoreMenu = ({
  objectActions,
  onImport,
  onRunAction,
  onSeed,
}: Pick<ViewHeaderProps, "objectActions" | "onImport" | "onRunAction" | "onSeed">) =>
  objectActions.length > 0 || onImport || onSeed ? (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="More actions" />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {objectActions.map((action) => (
          <DropdownMenuItem
            key={`${action.pluginId}:${action.id}`}
            onClick={() => {
              onRunAction(action);
            }}
          >
            <Icon name={action.icon} />
            {action.title}
          </DropdownMenuItem>
        ))}
        {objectActions.length > 0 && (onImport || onSeed) ? <DropdownMenuSeparator /> : null}
        {onImport ? (
          <DropdownMenuItem onClick={onImport}>
            <UploadIcon />
            Import
          </DropdownMenuItem>
        ) : null}
        {onSeed ? (
          <DropdownMenuItem onClick={onSeed}>
            <DicesIcon />
            Seed
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

const TOOLBAR =
  "flex h-10 shrink-0 items-center overflow-x-auto border-b px-5 [scrollbar-width:none] [&_[data-slot=input-group]]:border-border [&_[data-slot=input-group]]:bg-background [&_[data-slot=input-group]]:shadow-xs [&_[data-slot=select-trigger]]:border-border [&_[data-slot=select-trigger]]:bg-background [&_[data-slot=select-trigger]]:shadow-xs [&_[data-slot=select-trigger]]:hover:bg-muted";

/**
 * A records page's header: the object, the count its view type gives, plugin actions, Import and
 * Seed under More, and the type's "Add"; then the object's views, and the view's controls (the
 * children), each in a row of their own.
 */
export const ViewHeader = ({
  add,
  children,
  count,
  object,
  objectActions,
  onImport,
  onRunAction,
  onSeed,
  views,
}: ViewHeaderProps) => (
  <>
    <PageHeader
      icon={<Icon name={object.icon} />}
      tab={{ title: object.labelPlural }}
      title={
        <span className="flex items-center gap-2.5">
          {object.labelPlural}
          {hasContent(count) ? (
            <span className="flex items-center gap-2.5 font-normal text-muted-foreground tabular-nums">
              <span
                aria-hidden="true"
                className="h-4 w-px bg-border [&:has(+[data-slot=data-grid-row-count]:empty)]:hidden"
              />
              {count}
            </span>
          ) : null}
          <ReadOnlyBadge object={object} />
        </span>
      }
      actions={
        <>
          <SetKeyLink object={object} />
          <MoreMenu
            objectActions={objectActions}
            onImport={onImport}
            onRunAction={onRunAction}
            onSeed={onSeed}
          />
          {add ? (
            <Button
              size="sm"
              loading={add.pending}
              onClick={() => {
                add.onClick();
              }}
            >
              <PlusIcon />
              <span className="max-sm:sr-only">Add {object.labelSingular.toLowerCase()}</span>
            </Button>
          ) : null}
        </>
      }
    />
    {hasContent(views) ? <div className={VIEWS_ROW}>{views}</div> : null}
    {hasContent(children) ? <div className={TOOLBAR}>{children}</div> : null}
  </>
);
