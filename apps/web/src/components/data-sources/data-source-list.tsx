"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { ConnectableKindId } from "@repo/contract/data-source/kinds";
import {
  connectableKinds,
  DATA_SOURCE_KINDS,
  isConnectableKind,
} from "@repo/contract/data-source/kinds";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { ConnectSourceDialog } from "./connect-source-dialog";
import { AccessPill, KindPill, PendingWritesPill, StatusPill } from "./data-source-badges";

/**
 * Where the source is, under its name, in its kind's words (`summarize`), when the viewer is shown
 * its connection (those who may manage credentials).
 */
const SourceSummary = ({ source }: { source: DataSource }) => {
  const summary =
    source.connection === null
      ? null
      : (appRegistry.dataSourceKind(source.kind)?.summarize(source) ?? null);
  return summary === null ? null : (
    <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">{summary}</span>
  );
};

/**
 * Every data source of the workspace: the built-in one and the databases people connected, with
 * a button to connect each kind that can be. The page prefetches the list; its Suspense fallback
 * is the skeleton.
 */
export const DataSourceList = () => {
  const workspace = useWorkspaceSlug();
  const [connecting, setConnecting] = useState<ConnectableKindId | null>(null);
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: {} }));
  const mayConnect = useMayCall(["dataSources", "create"]);
  const kinds = mayConnect ? connectableKinds() : [];

  return (
    <SettingsSection
      title="Data sources"
      description="Where your records live. The built-in database holds the objects you create here; connect your own database to work on its tables in place — rows are read live, never copied."
      actions={
        kinds.length > 0
          ? kinds.map((kind) => (
              <Button key={kind.id} size="sm" onClick={() => setConnecting(kind.id)}>
                <PlusIcon />
                Connect {kind.title}
              </Button>
            ))
          : null
      }
    >
      {sources.data.dataSources.length > 0 ? (
        <ul className="divide-y rounded-lg border">
          {sources.data.dataSources.map((source) => (
            <li key={source.id}>
              <Link
                href={settingsHref(workspace, `data-sources/${encodeURIComponent(source.id)}`)}
                className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                  <Icon
                    name={DATA_SOURCE_KINDS[source.kind].icon}
                    className="size-4 text-muted-foreground"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{source.name}</span>
                    <KindPill source={source} />
                    <StatusPill source={source} />
                    {isConnectableKind(source.kind) ? <AccessPill source={source} /> : null}
                    <PendingWritesPill source={source} />
                  </span>
                  <SourceSummary source={source} />
                </span>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
                  {formatCount(source.objectCount)} {pluralNoun(source.objectCount, "object")}
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {kinds.map((kind) => (
        <ConnectSourceDialog
          key={kind.id}
          kind={kind.id}
          open={connecting === kind.id}
          onOpenChange={(open) => setConnecting(open ? kind.id : null)}
        />
      ))}
    </SettingsSection>
  );
};
