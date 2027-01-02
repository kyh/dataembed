"use client";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { DataObject, WriteRefusal } from "@repo/contract/object/object-schema";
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

import { PageHeader } from "#/components/app/page-header.tsx";
import { useShellFrame } from "#/components/app/shell-frame.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";

interface FixLink {
  href: `/${string}`;
  label: string;
}

const ReadOnlyBadge = ({ object }: { object: DataObject }) => {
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
      <PopoverTrigger render={<Button variant="outline" size="tag" />}>
        <LockIcon className="size-3" aria-hidden="true" />
        Read-only
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2">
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

const SetKeyLink = ({ object }: { object: DataObject }) => {
  const workspace = useWorkspaceSlug();
  const maySetKey = useMayCall(["objects", "setKey"]);

  return object.keyColumns === null && maySetKey ? (
    <Link
      href={objectSettingsHref(workspace, object.slug)}
      className={buttonVariants({ size: "sm", variant: "secondary" })}
    >
      <KeyRoundIcon data-icon="inline-start" />
      <span className="max-sm:sr-only">Set key</span>
    </Link>
  ) : null;
};

export interface ViewHeaderProps extends ViewTypeHeaderProps {
  object: DataObject;
  objectActions: PluginActionSummary[];
  /** Opens the CSV import; null when records can't be added to the object's table. */
  onImport: (() => void) | null;
  onRunAction: (action: PluginActionSummary) => void;
  /** Opens Seed test records; null when the viewer may not, or records can't be added. */
  onSeed: (() => void) | null;
  /** The object's views, beside the title. */
  views?: ReactNode;
}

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
  "flex shrink-0 items-center border-b ps-6 pe-3.5 max-md:px-3 max-md:py-2 md:min-h-10.5 md:py-1";

/**
 * A records page's header: the object, the count its view type gives, the object's views beside
 * them, plugin actions, Import and Seed under More, and the type's "Add"; then the view's controls
 * (the children) in a row of their own. With the page alone that is one row: the object, the
 * controls and a quieter "Add".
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
}: ViewHeaderProps) => {
  const framed = useShellFrame() === "editor";

  return (
    <>
      <PageHeader
        icon={<Icon name={object.icon} />}
        tab={{ icon: object.icon, path: `/objects/${object.slug}`, title: object.labelPlural }}
        title={
          <span className="flex items-center gap-2.5">
            {object.labelPlural}
            {hasContent(count) ? (
              <span className="flex items-center gap-2.5 font-normal tracking-normal text-subtle-foreground tabular-nums">
                <span
                  aria-hidden="true"
                  className="h-4 w-px shrink-0 bg-border [&:has(+[data-slot=data-grid-row-count]:empty)]:hidden"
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
                size="sm-to-icon"
                variant={framed ? "default" : "secondary"}
                loading={add.pending}
                onClick={() => {
                  add.onClick();
                }}
              >
                <PlusIcon data-icon="inline-start" />
                <span className="max-sm:sr-only">Add {object.labelSingular.toLowerCase()}</span>
              </Button>
            ) : null}
          </>
        }
      >
        {framed ? views : children}
      </PageHeader>
      {framed && hasContent(children) ? <div className={TOOLBAR}>{children}</div> : null}
    </>
  );
};
