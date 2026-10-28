"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon, PencilIcon, RefreshCwIcon, UnplugIcon } from "lucide-react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/components/sonner";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { AppIcon } from "@/components/app/app-icon";
import { TimeAgo } from "@/components/app/time-ago";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { useIsWorkspaceAdmin } from "@/hooks/use-is-workspace-admin";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

import { ConnectionDialog } from "./connection-dialog";
import {
  AccessPill,
  connectionAddress,
  KindPill,
  PendingWritesPill,
  StatusPill,
} from "./data-source-badges";
import { TablePicker } from "./table-picker";

const SSL_LABELS = { disable: "Off", require: "Encrypt only", "verify-full": "Verify" } as const;

const Detail = ({ label, children }: { children: ReactNode; label: string }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm">{children}</dd>
  </div>
);

const ObjectLinks = ({ objects }: { objects: CrmObject[] }) =>
  objects.length === 0 ? (
    <p className="text-sm text-muted-foreground">No objects yet.</p>
  ) : (
    <ul className="flex flex-wrap gap-2">
      {objects.map((object) => (
        <li key={object.id}>
          <Link
            href={`/objects/${object.slug}`}
            className="flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm hover:bg-accent/40"
          >
            <AppIcon name={object.icon} className="size-3.5 text-muted-foreground" />
            {object.labelPlural}
          </Link>
        </li>
      ))}
    </ul>
  );

const ConnectionCard = ({ admin, source }: { admin: boolean; source: DataSource }) => {
  // Where the database lives and how dataembed signs in to it: admins only (the server leaves the
  // fields out for members).
  const address = admin ? connectionAddress(source) : null;
  return (
    <dl className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-3">
      {address ? (
        <>
          <Detail label="Host">
            <span className="font-mono">
              {address.host}:{address.port}
            </span>
          </Detail>
          <Detail label="Database">
            <span className="font-mono">{address.database}</span>
          </Detail>
          <Detail label="User">
            <span className="font-mono">{address.username}</span>
          </Detail>
          <Detail label="Password">{source.hasPassword ? "Set (encrypted)" : "Not set"}</Detail>
          <Detail label="Encryption">{SSL_LABELS[address.sslMode]}</Detail>
        </>
      ) : null}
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
};

const PostgresActions = ({ source }: { source: DataSource }) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.dataSources.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.dataSources.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.objects.get.key() }),
    ]);
  const sync = useMutation(
    orpc.dataSources.sync.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async ({ added, missing }) => {
        toast.success(
          added === 0 && missing === 0
            ? "Already up to date"
            : `${added} new ${added === 1 ? "column" : "columns"}, ${missing} missing`,
        );
        await invalidate();
      },
    }),
  );
  const disconnect = useMutation(
    orpc.dataSources.delete.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async () => {
        toast.success(`${source.name} disconnected`);
        router.push("/settings/data-sources");
        await invalidate();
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
      },
      cancel: { label: "Cancel" },
      description:
        "Its objects, views and the values dataembed stored for them (AI fields, notes) are removed. Your database isn't touched.",
    });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
        <PencilIcon />
        Edit
      </Button>
      <Button
        variant="outline"
        size="sm"
        loading={sync.isPending}
        onClick={() => sync.mutate({ dataSource: source.id })}
      >
        <RefreshCwIcon />
        Sync
      </Button>
      <Button variant="destructive" size="sm" onClick={confirmDisconnect}>
        <UnplugIcon />
        Disconnect
      </Button>
      <ConnectionDialog open={editing} onOpenChange={setEditing} source={source} />
    </>
  );
};

/** The tables to import as objects; browsing them (introspection) is for admins only. */
const ImportTables = ({
  admin,
  dataSource,
  objects,
}: {
  admin: boolean;
  dataSource: DataSource;
  objects: CrmObject[];
}) =>
  admin ? (
    <TablePicker dataSourceId={dataSource.id} objects={objects} />
  ) : (
    <AdminOnlyNote>
      Only workspace admins can edit, sync or disconnect this database and import its tables.
    </AdminOnlyNote>
  );

/**
 * One data source: its connection, its objects, and (for Postgres) the tables to import. The page
 * prefetches the source and objects; its Suspense fallback is the skeleton. The connection details,
 * editing, syncing, disconnecting and importing are for admins; members see the source's kind,
 * status, access mode and objects.
 */
export const DataSourceDetail = ({ id }: { id: string }) => {
  const source = useSuspenseQuery(orpc.dataSources.get.queryOptions({ input: { dataSource: id } }));
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: {} }));
  const admin = useIsWorkspaceAdmin();

  const { dataSource } = source.data;
  const ownObjects = objects.data.objects.filter((object) => object.dataSourceId === dataSource.id);
  const managed = dataSource.kind === "managed";

  return (
    <SettingsSection
      title={
        <span className="flex flex-wrap items-center gap-2">
          <Link
            href="/settings/data-sources"
            aria-label="All data sources"
            className="rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ArrowLeftIcon className="size-4" />
          </Link>
          {dataSource.name}
          <KindPill source={dataSource} />
          <StatusPill source={dataSource} />
          {managed ? null : <AccessPill source={dataSource} />}
          <PendingWritesPill source={dataSource} />
        </span>
      }
      description={
        managed
          ? "Built into every workspace: a schema in dataembed's own Postgres. Objects you create here get real tables in it, with real columns for their fields. It can't be disconnected."
          : "A Postgres database you connected. Records are read live; dataembed never copies rows or alters your tables — fields you add are stored in dataembed."
      }
      actions={managed || !admin ? null : <PostgresActions source={dataSource} />}
    >
      {managed ? null : <ConnectionCard admin={admin} source={dataSource} />}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Objects</h3>
        <ObjectLinks objects={ownObjects} />
      </section>
      {managed ? null : <ImportTables admin={admin} dataSource={dataSource} objects={ownObjects} />}
    </SettingsSection>
  );
};
