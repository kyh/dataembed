"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PencilIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import { DATA_SOURCE_KINDS } from "@repo/contract/data-source/kinds";
import type {
  PostgresConnection,
  PostgresSslMode,
} from "@repo/contract/data-source/kinds/postgres";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { pluralize } from "@repo/contract/text";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { AppIcon } from "@/components/app/app-icon";
import { TimeAgo } from "@/components/app/time-ago";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsBackLink, SettingsSection } from "@/components/settings/settings-nav";
import { useMayCall } from "@/hooks/use-may-call";
import { orpc } from "@/orpc/client";

import { ConnectionDialog } from "./connection-dialog";
import { postgresSettingsOf } from "./connection-draft";
import { AccessPill, KindPill, PendingWritesPill, StatusPill } from "./data-source-badges";
import { TablePicker } from "./table-picker";

const ENCRYPTION_LABELS: Record<PostgresSslMode, string> = {
  disable: "Off",
  "verify-full": "Verify",
};

const Detail = ({ label, children }: { children: ReactNode; label: string }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm">{children}</dd>
  </div>
);

const ObjectLinks = ({ objects, workspace }: { objects: CrmObject[]; workspace: string }) =>
  objects.length === 0 ? (
    <p className="text-sm text-muted-foreground">No objects yet.</p>
  ) : (
    <ul className="flex flex-wrap gap-2">
      {objects.map((object) => (
        <li key={object.id}>
          <Link
            href={objectHref(workspace, object.slug)}
            className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm hover:bg-accent/40"
          >
            <AppIcon name={object.icon} className="size-3.5 text-muted-foreground" />
            {object.labelPlural}
          </Link>
        </li>
      ))}
    </ul>
  );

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
 * Where a connected database lives and how dataembed signs in to it, for those the server shows
 * it to (who may manage credentials). The password and the CA's certificate are never shown.
 */
const ConnectionDetails = ({
  secretsSet,
  settings,
}: {
  secretsSet: boolean;
  settings: PostgresConnection;
}) => (
  <dl className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-3">
    <Detail label="Host">
      <span className="font-mono">
        {settings.host}:{settings.port}
      </span>
    </Detail>
    <Detail label="Database">
      <span className="font-mono">{settings.database}</span>
    </Detail>
    <Detail label="User">
      <span className="font-mono">{settings.username}</span>
    </Detail>
    <Detail label="Password">{secretsSet ? "Set (encrypted)" : "Not set"}</Detail>
    <Detail label="Encryption">{ENCRYPTION_LABELS[settings.sslMode]}</Detail>
    <Detail label="CA">{settings.ca === null ? "System CAs" : "Custom CA"}</Detail>
  </dl>
);

/** Which of a source's actions the page offers: its kind has them, and the viewer may. */
interface SourceActionAccess {
  disconnect: boolean;
  edit: boolean;
  sync: boolean;
}

const useSourceActionAccess = (): SourceActionAccess => ({
  disconnect: useMayCall(["dataSources", "delete"]),
  edit: useMayCall(["dataSources", "updateConnection"]),
  sync: useMayCall(["dataSources", "sync"]),
});

/** Edit, sync and disconnect a source: each its kind has and the viewer may take. */
const SourceActions = ({ may, source }: { may: SourceActionAccess; source: DataSource }) => {
  const router = useRouter();
  const workspace = useWorkspaceSlug();
  const [editing, setEditing] = useState(false);
  const sync = useMutation(
    orpc.dataSources.sync.mutationOptions({
      onSuccess: ({ added, missing }) => {
        toast.success(
          added === 0 && missing === 0
            ? "Already up to date"
            : `${pluralize(added, "new column")}, ${missing} missing`,
        );
      },
    }),
  );
  // Its effects retire the source's own reads: they would only answer NOT_FOUND now, and this
  // page still shows them until the list opens (they are marked stale, not refetched).
  const disconnect = useMutation(
    orpc.dataSources.delete.mutationOptions({
      onSuccess: () => {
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
          await disconnect.mutateAsync({ dataSource: source.id });
        },
        variant: "destructive",
      },
      description:
        "Its objects, views and the values dataembed stored for them (AI fields, notes) are removed. Your database isn't touched.",
    });

  return (
    <>
      {may.edit ? (
        <>
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <PencilIcon />
            Edit
          </Button>
          <ConnectionDialog open={editing} onOpenChange={setEditing} source={source} />
        </>
      ) : null}
      {may.sync ? (
        <Button
          variant="outline"
          size="sm"
          loading={sync.isPending}
          onClick={() => sync.mutate({ dataSource: source.id })}
        >
          <RefreshCwIcon />
          Sync
        </Button>
      ) : null}
      {may.disconnect ? (
        <Button variant="destructive" size="sm" onClick={confirmDisconnect}>
          <UnplugIcon />
          Disconnect
        </Button>
      ) : null}
    </>
  );
};

/** The tables to import as objects, for those who may browse them (introspection). */
const ImportTables = ({ dataSource, objects }: { dataSource: DataSource; objects: CrmObject[] }) =>
  useMayCall(["dataSources", "introspect"]) ? (
    <TablePicker dataSourceId={dataSource.id} objects={objects} />
  ) : (
    <AdminOnlyNote>
      Only workspace admins can edit, sync or disconnect this database and import its tables.
    </AdminOnlyNote>
  );

/**
 * One data source: its facts, its connection, its objects, and (for a kind whose tables are
 * imported) the tables to import. What the page offers follows the kind's declaration: a kind
 * people connect can be edited and disconnected, one without DDL is synced and imported from.
 * The page prefetches the source and objects; its Suspense fallback is the skeleton. The
 * connection details, editing, syncing, disconnecting and importing are for admins; members see
 * the source's kind, status, access mode and objects.
 */
export const DataSourceDetail = ({ id }: { id: string }) => {
  const workspace = useWorkspaceSlug();
  const source = useSuspenseQuery(orpc.dataSources.get.queryOptions({ input: { dataSource: id } }));
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} }));
  const may = useSourceActionAccess();

  const { dataSource } = source.data;
  const ownObjects = objects.data.objects.filter((object) => object.dataSourceId === dataSource.id);
  const kind = DATA_SOURCE_KINDS[dataSource.kind];
  const connectable = kind.connect !== null;
  const imported = !kind.capabilities.ddl;
  const offered: SourceActionAccess = {
    disconnect: connectable && may.disconnect,
    edit: connectable && may.edit,
    sync: imported && may.sync,
  };
  const settings = postgresSettingsOf(dataSource);

  return (
    <SettingsSection
      title={
        <span className="flex flex-wrap items-center gap-2">
          <SettingsBackLink
            href={settingsHref(workspace, "data-sources")}
            label="All data sources"
          />
          {dataSource.name}
          <KindPill source={dataSource} />
          <StatusPill source={dataSource} />
          {connectable ? <AccessPill source={dataSource} /> : null}
          <PendingWritesPill source={dataSource} />
        </span>
      }
      description={kind.description}
      actions={
        offered.edit || offered.sync || offered.disconnect ? (
          <SourceActions may={offered} source={dataSource} />
        ) : null
      }
    >
      <SourceFacts source={dataSource} />
      {connectable && settings ? (
        <ConnectionDetails secretsSet={dataSource.secretsSet} settings={settings} />
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Objects</h3>
        <ObjectLinks objects={ownObjects} workspace={workspace} />
      </section>
      {imported ? <ImportTables dataSource={dataSource} objects={ownObjects} /> : null}
    </SettingsSection>
  );
};
