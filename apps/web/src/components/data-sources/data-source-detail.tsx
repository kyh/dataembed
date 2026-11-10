"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PencilIcon, PlugZapIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { DataSource, SourceHealth } from "@repo/contract/data-source/data-source-schema";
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
import { invalidateReads } from "@/orpc/query-client";
import { ContributionBoundary, UnknownContribution } from "@/plugins/contribution-boundary";
import { appRegistry } from "@/plugins/registry";

import { ConnectSourceDialog } from "./connect-source-dialog";
import {
  AccessPill,
  healthProblem,
  SourcePill,
  StatusPill,
  SYNC_POLL_MS,
} from "./data-source-badges";

const Detail = ({ label, children }: { children: ReactNode; label: string }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm">{children}</dd>
  </div>
);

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

const LastSynced = ({ source }: { source: DataSource }) => {
  if (source.health.state === "syncing") {
    return "Syncing…";
  }
  return source.introspectedAt ? <TimeAgo value={source.introspectedAt} /> : "Never";
};

const SourceFacts = ({ source }: { source: DataSource }) => (
  <dl className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-3">
    <Detail label="Schemas">
      <span className="font-mono">{source.schemas.join(", ")}</span>
    </Detail>
    <Detail label="Last checked">
      <TimeAgo value={source.checkedAt} />
    </Detail>
    <Detail label="Last synced">
      <LastSynced source={source} />
    </Detail>
  </dl>
);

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

interface SourceActionAccess {
  disconnect: boolean;
  edit: boolean;
  hide: boolean;
  sync: boolean;
  test: boolean;
}

const useSourceActionAccess = (): SourceActionAccess => ({
  disconnect: useMayCall(["dataSources", "delete"]),
  edit: useMayCall(["dataSources", "updateConnection"]),
  hide: useIsWorkspaceAdmin(),
  sync: useMayCall(["dataSources", "sync"]),
  test: useMayCall(["dataSources", "test"]),
});

type OfferedActions = Omit<SourceActionAccess, "hide">;

/** One of each, for the header and the health banner alike. */
const useSourceActions = (source: DataSource) => {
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
  const test = useMutation(
    orpc.dataSources.test.mutationOptions({
      onSuccess: (result) => {
        if (result.ok) {
          toast.success(`Connected to ${result.server}`);
        } else {
          toast.error(result.message);
        }
      },
    }),
  );
  const ref = { dataSource: source.id, workspace };
  return {
    editing,
    handleEdit: () => setEditing(true),
    handleEditingChange: setEditing,
    handleSync: () => sync.mutate(ref),
    handleTest: () => test.mutate(ref),
    syncPending: sync.isPending,
    testPending: test.isPending,
  };
};

type SourceActionsState = ReturnType<typeof useSourceActions>;

const EditButton = ({ actions }: { actions: SourceActionsState }) => (
  <Button variant="outline" size="sm" onClick={actions.handleEdit}>
    <PencilIcon />
    Edit
  </Button>
);

const SyncButton = ({ actions }: { actions: SourceActionsState }) => (
  <Button variant="outline" size="sm" loading={actions.syncPending} onClick={actions.handleSync}>
    <RefreshCwIcon />
    Sync
  </Button>
);

const TestButton = ({ actions }: { actions: SourceActionsState }) => (
  <Button variant="outline" size="sm" loading={actions.testPending} onClick={actions.handleTest}>
    <PlugZapIcon />
    Test again
  </Button>
);

interface HealthFixesProps {
  actions: SourceActionsState;
  health: SourceHealth;
  offered: OfferedActions;
}

/** Each failure's one way back. */
const HealthFixes = ({ actions, health, offered }: HealthFixesProps) => {
  switch (health.state) {
    case "ok":
    case "syncing": {
      return null;
    }
    case "sync_failed": {
      return offered.sync ? <SyncButton actions={actions} /> : null;
    }
    case "connection_failed": {
      return (
        <>
          {offered.test ? <TestButton actions={actions} /> : null}
          {offered.edit ? <EditButton actions={actions} /> : null}
        </>
      );
    }
    case "credentials_unreadable": {
      return offered.edit ? <EditButton actions={actions} /> : null;
    }
    default: {
      throw health satisfies never;
    }
  }
};

const SourceHealthBanner = ({
  actions,
  offered,
  source,
}: Omit<HealthFixesProps, "health"> & { source: DataSource }) => {
  const { health } = source;
  const problem = healthProblem(health);
  if (problem === null) {
    return null;
  }
  const sampleUnreadable = source.sample !== null && health.state === "credentials_unreadable";
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm",
        health.state === "sync_failed"
          ? "border-amber-500/40 bg-amber-500/10"
          : "border-destructive/40 bg-destructive/10",
      )}
    >
      <p className="min-w-0 flex-1">
        {problem}
        {sampleUnreadable ? " Disconnect the sample and use it again." : null}
      </p>
      <HealthFixes actions={actions} health={health} offered={offered} />
    </div>
  );
};

interface SourceActionsProps {
  actions: SourceActionsState;
  offered: OfferedActions;
  /** The source is gone: called before its reads are refreshed. */
  onDisconnected: () => void;
  source: DataSource;
}

const SourceActions = ({ actions, offered, onDisconnected, source }: SourceActionsProps) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const [dialog, setDialog] = useState<AlertHandle | null>(null);
  const disconnect = useMutation(
    orpc.dataSources.delete.mutationOptions({
      onSuccess: () => {
        // The confirm dialog awaits the delete, which stays pending until its reads land: the
        // page it confirmed on is gone now.
        dialog?.close();
        onDisconnected();
        toast.success(`${source.name} disconnected`);
        router.push(settingsHref(workspace, "data-sources"));
      },
    }),
  );
  const confirmDisconnect = () => {
    setDialog(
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
      }),
    );
  };

  return (
    <>
      {offered.edit ? <EditButton actions={actions} /> : null}
      {offered.sync ? <SyncButton actions={actions} /> : null}
      {offered.disconnect ? (
        <Button variant="destructive" size="sm" onClick={confirmDisconnect}>
          <UnplugIcon />
          Disconnect
        </Button>
      ) : null}
    </>
  );
};

/** The sample's connection is dataembed's, so it isn't shown or edited. */
const SourceDetail = ({ id, onDisconnected }: { id: string; onDisconnected: () => void }) => {
  const workspace = useWorkspaceSlug();
  const source = useSuspenseQuery({
    ...orpc.dataSources.get.queryOptions({ input: { dataSource: id, workspace } }),
    refetchInterval: (query) =>
      query.state.data?.dataSource.health.state === "syncing" ? SYNC_POLL_MS : false,
  });
  const { dataSource } = source.data;
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  // A background sync is no mutation and commits its tables all at once, so they are read again
  // here when it ends rather than polled while it runs.
  const queryClient = useQueryClient();
  const syncing = dataSource.health.state === "syncing";
  const wasSyncing = useRef(syncing);
  useEffect(() => {
    if (wasSyncing.current && !syncing) {
      void invalidateReads(queryClient, ["objects"]);
    }
    wasSyncing.current = syncing;
  }, [queryClient, syncing]);
  const may = useSourceActionAccess();
  const actions = useSourceActions(dataSource);

  const ownObjects = objects.data.objects.filter((object) => object.dataSourceId === dataSource.id);
  const sample = dataSource.sample !== null;
  const offered: OfferedActions = {
    disconnect: may.disconnect,
    edit: may.edit && !sample,
    sync: may.sync,
    test: may.test,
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
          <SourceActions
            actions={actions}
            offered={offered}
            onDisconnected={onDisconnected}
            source={dataSource}
          />
        ) : null
      }
    >
      <SourceHealthBanner actions={actions} offered={offered} source={dataSource} />
      <SourceFacts source={dataSource} />
      {!sample && dataSource.connection !== null ? <SourceConnection source={dataSource} /> : null}
      <SourceObjects mayHide={may.hide} objects={ownObjects} />
      {may.sync ? null : (
        <AdminOnlyNote>
          Only workspace admins can edit, sync or disconnect this database, or hide its tables.
        </AdminOnlyNote>
      )}
      {offered.edit ? (
        <ConnectSourceDialog
          open={actions.editing}
          onOpenChange={actions.handleEditingChange}
          source={dataSource}
        />
      ) : null}
    </SettingsSection>
  );
};

/**
 * Once disconnected, the source's read is dropped: read again it would answer NOT_FOUND, and the
 * page, rendered again on the way out, would suspend on it.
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
