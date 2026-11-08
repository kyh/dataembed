"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PencilIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { pluralize } from "@repo/contract/text";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { ErrorState } from "@/components/app/error-state";
import { TimeAgo } from "@/components/app/time-ago";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useIsWorkspaceAdmin } from "@/hooks/use-is-workspace-admin";
import { ObjectFlags } from "@/components/objects/object-flags";
import { ObjectVisibilitySwitch } from "@/components/objects/object-visibility-switch";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsBackLink, SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/client";
import { ContributionBoundary, UnknownContribution } from "@/plugins/contribution-boundary";
import { appRegistry } from "@/plugins/registry";

import { ConnectSourceDialog } from "./connect-source-dialog";
import { AccessPill, SourcePill, StatusPill } from "./data-source-badges";

const Detail = ({ label, children }: { children: ReactNode; label: string }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm">{children}</dd>
  </div>
);

/**
 * The source's tables, each opening its records, with a switch (for those who may hide them) that
 * leaves one out of the sidebar, the home page and the command menu.
 */
const SourceObjects = ({ mayHide, objects }: { mayHide: boolean; objects: CrmObject[] }) => {
  const workspace = useWorkspaceSlug();
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h3 className="text-sm font-semibold">Objects</h3>
        {mayHide && objects.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            Switch a table off to leave it out of the sidebar, home and search. It stays readable
            and writable.
          </p>
        ) : null}
      </div>
      {objects.length === 0 ? (
        <p className="text-sm text-muted-foreground">No objects yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {objects.map((object) => (
            <li key={object.id} className="flex items-center gap-3 px-3 py-2">
              <Link
                href={objectHref(workspace, object.slug)}
                className="flex min-w-0 flex-1 items-center gap-2 text-sm outline-none hover:underline focus-visible:underline"
              >
                <Icon name={object.icon} className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{object.labelPlural}</span>
                <span className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">
                  {object.sourceSchema}.{object.sourceTable}
                </span>
              </Link>
              <ObjectFlags object={object} />
              {mayHide ? <ObjectVisibilitySwitch object={object} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

/** What any source shows: its schemas, when it was last checked and synced, its last error. */
const SourceFacts = ({ source }: { source: DataSource }) => (
  <dl className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-3">
    <Detail label="Schemas">
      <span className="font-mono">{source.schemas.join(", ")}</span>
    </Detail>
    <Detail label="Last checked">
      {source.checkedAt ? <TimeAgo value={source.checkedAt} /> : "Never"}
    </Detail>
    <Detail label="Last synced">
      {source.introspectedAt ? <TimeAgo value={source.introspectedAt} /> : "Never"}
    </Detail>
    {source.lastError ? (
      <div className="col-span-full rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs">
        {source.lastError}
      </div>
    ) : null}
  </dl>
);

/**
 * Where a connected source lives and how dataembed signs in to it, in the connection form's words
 * (its plugin's `ConnectionDetails`), for those the server shows the connection to.
 */
const SourceConnection = ({ source }: { source: DataSource }) => {
  const form = appRegistry.connectionForm;
  const title = form?.title ?? "Connection details";
  const Details = form?.binding.ConnectionDetails;
  return (
    <ContributionBoundary id={form?.id ?? "connection-form"} title={title}>
      {Details ? <Details source={source} /> : <UnknownContribution title={title} />}
    </ContributionBoundary>
  );
};

/** What the viewer may do to a source and its tables. */
interface SourceActionAccess {
  disconnect: boolean;
  edit: boolean;
  /** Hide its tables (`objects.update` with `isHidden`: owners and admins). */
  hide: boolean;
  sync: boolean;
}

const useSourceActionAccess = (): SourceActionAccess => ({
  disconnect: useMayCall(["dataSources", "delete"]),
  edit: useMayCall(["dataSources", "updateConnection"]),
  hide: useIsWorkspaceAdmin(),
  sync: useMayCall(["dataSources", "sync"]),
});

/**
 * The actions the page offers: each the viewer may take (the sample's connection is
 * dataembed's).
 */
interface OfferedActions {
  disconnect: boolean;
  edit: boolean;
  sync: boolean;
}

interface SourceActionsProps {
  offered: OfferedActions;
  /** The source is gone: called before its reads are refreshed. */
  onDisconnected: () => void;
  source: DataSource;
}

/** Edit, sync and disconnect a source, as offered. */
const SourceActions = ({ offered, onDisconnected, source }: SourceActionsProps) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const [editing, setEditing] = useState(false);
  const sync = useMutation(
    orpc.dataSources.sync.mutationOptions({
      onSuccess: ({ added, missing, tables }) => {
        toast.success(
          added === 0 && missing === 0 && tables === 0
            ? "Already up to date"
            : `${pluralize(tables, "new table")}, ${pluralize(added, "new column")}, ${missing} missing`,
        );
      },
    }),
  );
  const disconnect = useMutation(
    orpc.dataSources.delete.mutationOptions({
      onSuccess: () => {
        // The confirm dialog awaits the delete, which stays pending until its reads land: the
        // page it confirmed on is gone now.
        alertDialog.close();
        onDisconnected();
        toast.success(`${source.name} disconnected`);
        router.push(settingsHref(workspace, "data-sources"));
      },
    }),
  );
  const confirmDisconnect = () =>
    alertDialog.open(`Disconnect ${source.name}?`, {
      action: {
        label: "Disconnect",
        onClick: async () => {
          await disconnect.mutateAsync({ dataSource: source.id, workspace });
        },
        variant: "destructive",
      },
      description:
        source.sample === null
          ? "Its objects, views and activity in dataembed are removed. Your database isn't touched."
          : "The sample database is deleted, with its objects, views and activity. This can't be undone.",
    });

  return (
    <>
      {offered.edit ? (
        <>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <PencilIcon />
            Edit
          </Button>
          <ConnectSourceDialog open={editing} onOpenChange={setEditing} source={source} />
        </>
      ) : null}
      {offered.sync ? (
        <Button
          variant="outline"
          size="sm"
          loading={sync.isPending}
          onClick={() => sync.mutate({ dataSource: source.id, workspace })}
        >
          <RefreshCwIcon />
          Sync
        </Button>
      ) : null}
      {offered.disconnect ? (
        <Button variant="destructive" size="sm" onClick={confirmDisconnect}>
          <UnplugIcon />
          Disconnect
        </Button>
      ) : null}
    </>
  );
};

/**
 * One data source: its facts, its connection and its objects. The sample's connection is
 * dataembed's, so it isn't shown or edited; any source is synced and disconnected. The page
 * prefetches the source and objects; its Suspense fallback is the skeleton. The connection
 * details, editing, syncing, disconnecting and hiding tables are for admins; members see the
 * source's status, access mode and objects.
 */
const SourceDetail = ({ id, onDisconnected }: { id: string; onDisconnected: () => void }) => {
  const workspace = useWorkspaceSlug();
  const source = useSuspenseQuery(
    orpc.dataSources.get.queryOptions({ input: { dataSource: id, workspace } }),
  );
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const may = useSourceActionAccess();

  const { dataSource } = source.data;
  const ownObjects = objects.data.objects.filter((object) => object.dataSourceId === dataSource.id);
  const sample = dataSource.sample !== null;
  const offered: OfferedActions = {
    disconnect: may.disconnect,
    edit: may.edit && !sample,
    sync: may.sync,
  };

  return (
    <SettingsSection
      title={
        <span className="flex flex-wrap items-center gap-2">
          <SettingsBackLink
            href={settingsHref(workspace, "data-sources")}
            label="All data sources"
          />
          {dataSource.name}
          <SourcePill source={dataSource} />
          <StatusPill source={dataSource} />
          <AccessPill source={dataSource} />
        </span>
      }
      description={
        sample
          ? "dataembed's sample database: companies, people and deals of this workspace's own, to change as you like. It stays until you disconnect it."
          : "A Postgres database: each of its tables is an object, its rows read live, never copied."
      }
      actions={
        offered.edit || offered.sync || offered.disconnect ? (
          <SourceActions offered={offered} onDisconnected={onDisconnected} source={dataSource} />
        ) : null
      }
    >
      <SourceFacts source={dataSource} />
      {!sample && dataSource.connection !== null ? <SourceConnection source={dataSource} /> : null}
      <SourceObjects mayHide={may.hide} objects={ownObjects} />
      {may.sync ? null : (
        <AdminOnlyNote>
          Only workspace admins can edit, sync or disconnect this database, or hide its tables.
        </AdminOnlyNote>
      )}
    </SettingsSection>
  );
};

/**
 * Once disconnected, the source's own read goes and the page says so until the list opens: read
 * again with the rest, it would answer NOT_FOUND, and the source's page, rendered again on the
 * way out, would suspend on it.
 */
export const DataSourceDetail = ({ id }: { id: string }) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [disconnected, setDisconnected] = useState(false);
  const onDisconnected = () => {
    setDisconnected(true);
    queryClient.removeQueries({ queryKey: orpc.dataSources.key({ input: { dataSource: id } }) });
  };
  if (disconnected) {
    return (
      <ErrorState
        title="Data source disconnected"
        message="Its objects, views and activity were removed from dataembed."
        back={{ href: settingsHref(workspace, "data-sources"), label: "All data sources" }}
        withHeader={false}
      />
    );
  }
  return <SourceDetail id={id} onDisconnected={onDisconnected} />;
};
