"use client";

import { canChangeSchema } from "@repo/contract/data-source/data-source-schema";
import { formatCount } from "@repo/contract/text";
import {
  objectSettingsHref,
  schemaHref,
  settingsHref,
} from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { ChevronRightIcon, DatabaseIcon, PlusIcon, WorkflowIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ObjectFlags } from "#/app/(app)/[workspace]/settings/_components/object-flags.tsx";
import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { CreateTableDialog } from "#/components/schema/create-table-dialog.tsx";
import { inOrder } from "#/components/settings/in-order.ts";
import { ReorderArrows } from "#/components/settings/reorder.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { EmptyNote } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

export const ObjectList = () => {
  const workspace = useWorkspaceSlug();
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const sourceNames = new Map(sources.data.dataSources.map((source) => [source.id, source.name]));

  const schemaSources = sources.data.dataSources.filter((source) =>
    canChangeSchema(source.accessMode),
  );

  const mayCreateTable = useMayCall(["schema", "change"]);
  const [creatingTable, setCreatingTable] = useState(false);

  const offerUndo = useUndo();
  const reorder = useMutation(orpc.objects.reorder.mutationOptions());

  const list = reorder.isPending
    ? inOrder(objects.data.objects, reorder.variables.objects)
    : objects.data.objects;

  const ids = list.map((object) => object.id);

  return (
    <SettingsPage
      title="Objects"
      description="Every table of your connected databases, in the order the sidebar and home show them. A sync of a data source adds the tables made since."
      actions={
        <>
          {list.length > 0 ? (
            <Link
              href={schemaHref(workspace)}
              className={buttonVariants({ size: "sm", variant: "outline" })}
            >
              <WorkflowIcon />
              Schema diagram
            </Link>
          ) : null}
          {mayCreateTable && schemaSources.length > 0 ? (
            <Button
              size="sm"
              onClick={() => {
                setCreatingTable(true);
              }}
            >
              <PlusIcon />
              New table
            </Button>
          ) : null}
        </>
      }
    >
      {list.length > 0 ? (
        <div className="relative min-w-0 overflow-x-auto rounded-card border bg-fill-hover">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-16 px-3 py-2 font-medium">
                  <span className="sr-only">Order</span>
                </th>
                <th className="px-4 py-2 font-medium">Object</th>
                <th className="px-4 py-2 font-medium">Data source</th>
                <th className="px-4 py-2 font-medium">Table</th>
                <th className="px-4 py-2 text-right font-medium">Fields</th>
                <th className="w-8">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map((object, index) => (
                <tr key={object.id} className="group hover:bg-accent/30">
                  <td className="px-3 py-1.5">
                    <ReorderArrows
                      ids={ids}
                      index={index}
                      label={object.labelPlural}
                      onMove={(order) => {
                        reorder.mutate(
                          { objects: order, workspace },
                          {
                            onSuccess: ({ activityIds }) => {
                              offerUndo("Objects reordered", activityIds);
                            },
                          },
                        );
                      }}
                      pending={reorder.isPending}
                    />
                  </td>
                  <td className="px-4 py-2">
                    <Link
                      href={objectSettingsHref(workspace, object.slug)}
                      className="flex items-center gap-2 font-medium outline-none focus-visible:underline"
                    >
                      <Icon name={object.icon} className="size-4 text-muted-foreground" />
                      {object.labelPlural}
                      <span className="font-mono text-xs font-normal text-muted-foreground">
                        {object.slug}
                      </span>
                      <ObjectFlags object={object} />
                    </Link>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {sourceNames.get(object.dataSourceId) ?? "—"}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-muted-foreground">
                    {object.sourceSchema}.{object.sourceTable}
                  </td>
                  <td className="px-4 py-2 text-right text-muted-foreground tabular-nums">
                    {formatCount(object.visibleFieldCount)}
                  </td>
                  <td className="pr-3">
                    <ChevronRightIcon className="size-4 text-muted-foreground" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyNote icon={DatabaseIcon}>
          <p>
            No tables yet: connect a database in{" "}
            <Link
              href={settingsHref(workspace, "data-sources")}
              className="font-medium text-foreground underline-offset-2 hover:underline"
            >
              Data sources
            </Link>
            .
          </p>
        </EmptyNote>
      )}
      <CreateTableDialog
        open={creatingTable}
        onOpenChange={setCreatingTable}
        sources={schemaSources}
      />
    </SettingsPage>
  );
};
