"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { formatCount, pluralNoun } from "@repo/contract/text";
import { dataSourceSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useSelector } from "@tanstack/react-store";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { pastedConnection } from "#/components/app/desktop-connection-link.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import {
  ConnectChoice,
  TryDemoMenu,
  useOpenConnectedSource,
} from "#/components/data-sources/connect-choice.tsx";
import {
  ConnectSourceDialog,
  useSourceForms,
} from "#/components/data-sources/connect-source-dialog.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { orpc } from "#/orpc/client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";
import { STORED_SOURCE_TYPE } from "#/plugin-host/source-forms.ts";

import { BridgeList } from "./bridge-list.tsx";
import { AccessPill, SourcePill, StatusPill } from "./data-source-badges.tsx";

const SourceSummary = ({ source }: { source: DataSource }) => {
  const summary =
    source.connection === null
      ? null
      : (appRegistry.dataSourceType(STORED_SOURCE_TYPE)?.binding.summarize(source) ?? null);

  return summary === null ? null : (
    <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">{summary}</span>
  );
};

/**
 * `origin`: the app's, for the command that pairs a bridge. One connect dialog, opened by a click
 * or filled by a connection string (a `postgres://` link's, This Mac's Add); a workspace's first
 * source opens its first object, any other its page here.
 */
export const DataSourceList = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const [connecting, setConnecting] = useState(false);
  const pasted = useSelector(pastedConnection);
  const openConnected = useOpenConnectedSource();
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const mayUseDemo = useMayCall(["dataSources", "connectDemo"]);
  const maySeeBridges = useMayCall(["bridges", "list"]);
  const { choices, resolve } = useSourceForms();
  const empty = sources.data.dataSources.length === 0;
  const connectsMore = mayConnect && choices.length > 0 && !empty;

  const offersDemo =
    !empty &&
    mayUseDemo &&
    sources.data.demos.length > 0 &&
    sources.data.dataSources.every((source) => source.demo === null);

  return (
    <SettingsPage
      title="Data sources"
      description="Where your records live: connect your own database to work on its tables in place — rows are read live, never copied."
      actions={
        offersDemo || connectsMore ? (
          <>
            {offersDemo ? <TryDemoMenu demos={sources.data.demos} size="sm" /> : null}
            {connectsMore ? (
              <Button
                size="sm"
                onClick={() => {
                  setConnecting(true);
                }}
              >
                <PlusIcon data-icon="inline-start" />
                Connect {resolve(null)?.title ?? "database"}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {empty ? (
        <ConnectChoice
          onConnect={(typed) => {
            pastedConnection.set(typed);
            setConnecting(true);
          }}
        />
      ) : null}
      {empty ? null : (
        <ul className="divide-y raised">
          {sources.data.dataSources.map((source) => (
            <li key={source.id}>
              <Link
                href={dataSourceSettingsHref(workspace, source.id)}
                className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-fill-hover">
                  <Icon
                    name={source.demo === null ? "database" : "layout-template"}
                    className="size-4 text-muted-foreground"
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{source.name}</span>
                    <SourcePill source={source} />
                    <StatusPill source={source} />
                    <AccessPill source={source} />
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
      )}
      {mayConnect && choices.length > 0 ? (
        <ConnectSourceDialog
          open={connecting || pasted !== null}
          pasted={pasted ?? undefined}
          onOpenChange={(open) => {
            setConnecting(open);

            if (!open) {
              pastedConnection.set(null);
            }
          }}
          onConnected={(connected) => {
            if (sources.data.dataSources.every((source) => source.id === connected.id)) {
              void openConnected(connected);
            } else {
              router.push(dataSourceSettingsHref(workspace, connected.id));
            }
          }}
        />
      ) : null}
      {maySeeBridges ? <BridgeList origin={origin} /> : null}
    </SettingsPage>
  );
};
