"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { AppIcon } from "@/components/app/app-icon";
import { SettingsSection } from "@/components/settings/settings-nav";
import { formatCount } from "@/lib/format";
import { orpc } from "@/orpc/react";

import { CreateObjectDialog } from "./create-object-dialog";

/** The workspace's objects with where they live and how many fields they have. */
export const ObjectList = () => {
  const [creating, setCreating] = useState(false);
  const objects = useQuery(orpc.objects.list.queryOptions());
  const sources = useQuery(orpc.dataSources.list.queryOptions());
  const list = useMemo(() => objects.data?.objects ?? [], [objects.data]);
  const schemas = useQueries({
    queries: list.map((object) => orpc.objects.get.queryOptions({ input: { object: object.id } })),
  });
  const sourceNames = new Map(
    (sources.data?.dataSources ?? []).map((source) => [source.id, source.name]),
  );

  return (
    <SettingsSection
      title="Objects"
      description="The kinds of records in your workspace. Create objects in the built-in database, or import tables from a connected one."
      actions={
        <Button size="sm" onClick={() => setCreating(true)}>
          <PlusIcon />
          New object
        </Button>
      }
    >
      {objects.isPending ? <Skeleton className="h-40" /> : null}
      {objects.isError ? <p className="text-sm text-destructive">{objects.error.message}</p> : null}
      {list.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Object</th>
                <th className="px-4 py-2 font-medium">Data source</th>
                <th className="px-4 py-2 font-medium">Origin</th>
                <th className="px-4 py-2 text-right font-medium">Fields</th>
                <th className="w-8">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {list.map((object, index) => {
                const fieldCount = schemas[index]?.data?.attributes.filter(
                  (attribute) => !attribute.isHidden,
                ).length;
                return (
                  <tr key={object.id} className="group hover:bg-accent/30">
                    <td className="px-4 py-2">
                      <Link
                        href={`/settings/objects/${object.slug}`}
                        className="flex items-center gap-2 font-medium outline-none focus-visible:underline"
                      >
                        <AppIcon name={object.icon} className="size-4 text-muted-foreground" />
                        {object.labelPlural}
                        <span className="font-mono text-xs font-normal text-muted-foreground">
                          {object.slug}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {sourceNames.get(object.dataSourceId) ?? "—"}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {object.origin === "managed"
                        ? "Created here"
                        : `Imported ${object.sourceSchema}.${object.sourceTable}`}
                    </td>
                    <td className="px-4 py-2 text-right text-muted-foreground tabular-nums">
                      {fieldCount === undefined ? "…" : formatCount(fieldCount)}
                    </td>
                    <td className="pr-3">
                      <ChevronRightIcon className="size-4 text-muted-foreground" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <CreateObjectDialog open={creating} onOpenChange={setCreating} />
    </SettingsSection>
  );
};
