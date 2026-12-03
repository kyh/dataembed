"use client";

import type { DataSource, SourceHealth } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { pluralize } from "@repo/contract/text";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { PencilIcon, PlugZapIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { ObjectFlags } from "#/app/(app)/[workspace]/settings/_components/object-flags.tsx";
import { ObjectVisibilitySwitch } from "#/app/(app)/[workspace]/settings/_components/object-visibility-switch.tsx";
import { ErrorState } from "#/components/app/error-state.tsx";
import { GivePasswordButton } from "#/components/app/give-password.tsx";
import { TimeAgo } from "#/components/app/time-ago.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { SettingsBackLink, SettingsPage } from "#/components/settings/settings-page.tsx";
import { orpc } from "#/orpc/client.ts";
import { ContributionBoundary, UnknownContribution } from "#/plugin-host/contribution-boundary.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";

import { BridgeState } from "./bridge-state.tsx";
import { ConnectSourceDialog } from "./connect-source-dialog.tsx";
import { CopyTablesButton } from "./copy-tables-dialog.tsx";
import { AccessPill, healthProblem, SourcePill, StatusPill } from "./data-source-badges.tsx";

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
        <ul className="divide-y rounded-card border bg-fill-hover">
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

  return source.introspectedAt !== null && source.introspectedAt !== "" ? (
    <TimeAgo value={source.introspectedAt} />
  ) : (
    "Never"
  );
};

const SourceFacts = ({ source }: { source: DataSource }) => (
  <dl className="grid grid-cols-2 gap-4 rounded-card border bg-fill-hover p-4 sm:grid-cols-3">
    {source.bridge === null ? null : (
      <Detail label="Bridge">
        <BridgeState bridge={source.bridge} />
      </Detail>
    )}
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
  const form = appRegistry.dataSourceType;
  const title = form?.title ?? "Connection details";
  const Details = form?.binding.DataSourceDetails;

  return (
    <ContributionBoundary id={form?.id ?? "data-source-type"} title={title}>
      {Details ? <Details source={source} /> : <UnknownContribution title={title} />}
    </ContributionBoundary>
  );
};

type OfferedActions = Record<"disconnect" | "edit" | "sync" | "test", boolean>;

const useSourceActions = (source: DataSource) => {
  const workspace = useWorkspaceSlug();
  const [editing, setEditing] = useState(false);

  const sync = useMutation(
    orpc.dataSources.sync.mutationOptions({
      onSuccess: ({ added, missing, tables }) => {
        toast.success(
          added === 0 && missing === 0 && tables === 0
            ? "Already up to date"
            : `${pluralize(tables, "new table")}, ${pluralize(added, "new column")}, ${pluralize(missing, "missing column")}`,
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
    handleEdit: () => {
      setEditing(true);
    },
    handleEditingChange: setEditing,
    handleSync: () => {
      sync.mutate(ref);
    },
    handleTest: () => {
      test.mutate(ref);
    },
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
  sourceId: string;
}

const HealthFixes = ({ actions, health, offered, sourceId }: HealthFixesProps) => {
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
          {health.kind === "needs_password" ? <GivePasswordButton dataSource={sourceId} /> : null}
          {offered.test ? <TestButton actions={actions} /> : null}
          {offered.edit ? <EditButton actions={actions} /> : null}
        </>
      );
    }

    case "bridge_offline": {
      return offered.test ? <TestButton actions={actions} /> : null;
    }

    case "credentials_unreadable": {
      return offered.edit ? <EditButton actions={actions} /> : null;
    }

    default: {
      const exhaustive: never = health;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const SourceHealthBanner = ({
  actions,
  offered,
  source,
}: Omit<HealthFixesProps, "health" | "sourceId"> & { source: DataSource }) => {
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
        "flex flex-wrap items-center gap-3 rounded-card border bg-fill-hover px-4 py-3 text-sm",
        health.state === "sync_failed" || health.state === "bridge_offline"
          ? "border-amber-500/40 bg-amber-500/10"
          : "border-destructive/40 bg-destructive/10",
      )}
    >
      <p className="min-w-0 flex-1">
        {problem}
        {sampleUnreadable ? " Disconnect the sample and use it again." : null}
      </p>
      <HealthFixes actions={actions} health={health} offered={offered} sourceId={source.id} />
    </div>
  );
};

interface SourceActionsProps {
  actions: SourceActionsState;
  offered: OfferedActions;
  onDisconnected: () => void;
  source: DataSource;
}

const SourceActions = ({ actions, offered, onDisconnected, source }: SourceActionsProps) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const [dialog, setDialog] = useState<AlertHandle | null>(null);

  const disconnect = useMutation(
    orpc.dataSources.disconnect.mutationOptions({
      onSuccess: () => {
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

const SourceDetail = ({
  dataSourceId,
  onDisconnected,
}: {
  dataSourceId: string;
  onDisconnected: () => void;
}) => {
  const workspace = useWorkspaceSlug();

  const source = useSuspenseQuery(
    orpc.dataSources.get.queryOptions({ input: { dataSource: dataSourceId, workspace } }),
  );

  const { dataSource } = source.data;
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  const actions = useSourceActions(dataSource);

  const ownObjects = objects.data.objects.filter((object) => object.dataSourceId === dataSource.id);
  const sample = dataSource.sample !== null;

  const offered: OfferedActions = {
    disconnect: useMayCall(["dataSources", "disconnect"]),
    edit: useMayCall(["dataSources", "updateConnection"]) && !sample,
    sync: useMayCall(["dataSources", "sync"]),
    test: useMayCall(["dataSources", "test"]),
  };

  const mayHide = useMayCall(["objects", "update"]);

  return (
    <SettingsPage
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
        <>
          <CopyTablesButton from={dataSource} />
          {offered.edit || offered.sync || offered.disconnect ? (
            <SourceActions
              actions={actions}
              offered={offered}
              onDisconnected={onDisconnected}
              source={dataSource}
            />
          ) : null}
        </>
      }
    >
      <SourceHealthBanner actions={actions} offered={offered} source={dataSource} />
      <SourceFacts source={dataSource} />
      {dataSource.connection === null ? null : <SourceConnection source={dataSource} />}
      <SourceObjects mayHide={mayHide} objects={ownObjects} />
      {offered.sync ? null : (
        <AdminOnlyNote>
          Only workspace admins can edit, sync or disconnect this database.
        </AdminOnlyNote>
      )}
      {offered.edit ? (
        <ConnectSourceDialog
          open={actions.editing}
          onOpenChange={actions.handleEditingChange}
          source={dataSource}
        />
      ) : null}
    </SettingsPage>
  );
};

/**
 * Once disconnected, the source's read is dropped: read again it would answer NOT_FOUND, and the
 * page, rendered again on the way out, would suspend on it.
 */
export const DataSourceDetail = ({ dataSourceId }: { dataSourceId: string }) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [disconnected, setDisconnected] = useState(false);

  const onDisconnected = () => {
    setDisconnected(true);
    queryClient.removeQueries({
      queryKey: orpc.dataSources.key({ input: { dataSource: dataSourceId } }),
    });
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

  return <SourceDetail dataSourceId={dataSourceId} onDisconnected={onDisconnected} />;
};
