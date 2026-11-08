"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, PlusIcon } from "lucide-react";
import { ORPCError } from "@orpc/client";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";

import { CreateTableDialog } from "@/components/schema/create-table-dialog";
import { SettingsSection } from "@/components/settings/settings-nav";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { listChangedData } from "@repo/contract/error-data";
import { formatCount } from "@repo/contract/text";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import { ObjectFlags } from "./object-flags";

const allowsSchemaChanges = (source: DataSource) => source.accessMode === "schema_write";

/**
 * The workspace's objects in their order (the sidebar and home follow it), with the table each
 * reads, how many fields they have, and whether an admin hid them or their table is gone; Move up
 * / Move down change the order. New table creates one in a source that allows schema changes, for
 * owners and admins. The page prefetches the objects and data sources; its Suspense fallback is
 * the skeleton.
 */
export const ObjectList = () => {
  const workspace = useWorkspaceSlug();
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const list = objects.data.objects;
  const sourceNames = new Map(sources.data.dataSources.map((source) => [source.id, source.name]));
  const mayCreateTable = useMayCall(["schema", "change"]);
  const [creatingTable, setCreatingTable] = useState(false);

  const reorder = useMutation(
    orpc.objects.reorder.mutationOptions({
      meta: { errorToast: false },
      // A move names every object the page shows: refused (`listChangedData`) when a sync or a
      // disconnect elsewhere changed them since. The arrows wait for the order the move (or its
      // refusal) left, read again: the next move starts from it.
      onError: (error) => {
        showError(
          error instanceof ORPCError && listChangedData.safeParse(error.data).success
            ? "The objects changed in the meantime. Try again."
            : error,
        );
      },
    }),
  );
  const move = (index: number, delta: number) => {
    const target = index + delta;
    const ids = list.map((object) => object.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined || target < 0 || target > ids.length) {
      return;
    }
    ids.splice(target, 0, moved);
    reorder.mutate({ objects: ids, workspace });
  };

  return (
    <SettingsSection
      title="Objects"
      description="Every table of your connected databases, in the order the sidebar and home show them. A sync of a data source adds the tables made since."
      actions={
        mayCreateTable && sources.data.dataSources.some(allowsSchemaChanges) ? (
          <Button size="sm" onClick={() => setCreatingTable(true)}>
            <PlusIcon />
            New table
          </Button>
        ) : null
      }
    >
      {list.length > 0 ? (
        <div className="relative min-w-0 overflow-x-auto rounded-lg border">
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
                    <div className="flex">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Move ${object.labelPlural} up`}
                        disabled={index === 0 || reorder.isPending}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Move ${object.labelPlural} down`}
                        disabled={index === list.length - 1 || reorder.isPending}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDownIcon />
                      </Button>
                    </div>
                  </td>
                  <td className="px-4 py-2">
                    <Link
                      href={settingsHref(workspace, `objects/${object.slug}`)}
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
      ) : null}
      <CreateTableDialog open={creatingTable} onOpenChange={setCreatingTable} />
    </SettingsSection>
  );
};
