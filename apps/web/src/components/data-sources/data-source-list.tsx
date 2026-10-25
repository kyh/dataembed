"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, DatabaseIcon, PlusIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";

import { SettingsSection } from "@/components/settings/settings-nav";
import { formatCount } from "@/lib/format";
import { orpc } from "@/orpc/react";

import { ConnectionDialog } from "./connection-dialog";
import { AccessPill, connectionSummary, KindPill, StatusPill } from "./data-source-badges";

/** Every data source of the workspace: the built-in one and connected Postgres databases. */
export const DataSourceList = () => {
  const [connecting, setConnecting] = useState(false);
  const sources = useQuery(orpc.dataSources.list.queryOptions());

  return (
    <SettingsSection
      title="Data sources"
      description="Where your records live. The built-in database holds the objects you create here; connect your own Postgres to work on its tables in place — rows are read live, never copied."
      actions={
        <Button size="sm" onClick={() => setConnecting(true)}>
          <PlusIcon />
          Connect Postgres
        </Button>
      }
    >
      {sources.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : null}
      {sources.isError ? <p className="text-sm text-destructive">{sources.error.message}</p> : null}
      {sources.data ? (
        <ul className="divide-y rounded-lg border">
          {sources.data.dataSources.map((source) => (
            <li key={source.id}>
              <Link
                href={`/settings/data-sources/${source.id}`}
                className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                  <DatabaseIcon className="size-4 text-muted-foreground" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{source.name}</span>
                    <KindPill source={source} />
                    <StatusPill source={source} />
                    {source.kind === "postgres" ? <AccessPill source={source} /> : null}
                  </span>
                  <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">
                    {connectionSummary(source)}
                  </span>
                </span>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
                  {formatCount(source.objectCount)}{" "}
                  {source.objectCount === 1 ? "object" : "objects"}
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <ConnectionDialog open={connecting} onOpenChange={setConnecting} />
    </SettingsSection>
  );
};
