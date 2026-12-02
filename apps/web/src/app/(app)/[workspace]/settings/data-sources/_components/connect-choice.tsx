"use client";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { IconName } from "@repo/contract/icon";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { dataSourceSettingsHref, objectHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { orpc } from "#/orpc/client.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { ConnectSourceDialog } from "./connect-source-dialog.tsx";

const sourceHref = (workspace: string, objects: readonly CrmObject[], source: DataSource) => {
  const first = objects.find((object) => object.dataSourceId === source.id && isListed(object));

  return first ? objectHref(workspace, first.slug) : dataSourceSettingsHref(workspace, source.id);
};

const useOpenConnectedSource = () => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();

  return async (source: DataSource) => {
    const listed = await queryClient
      .query(orpc.objects.list.queryOptions({ input: { workspace } }))
      .catch(() => null);

    const objects: CrmObject[] = listed?.objects ?? [];

    router.push(sourceHref(workspace, objects, source));
  };
};

const ChoiceCard = ({
  action,
  children,
  icon,
  title,
}: {
  action: ReactNode;
  children: ReactNode;
  icon: IconName;
  title: string;
}) => (
  <div className="flex flex-col gap-4 rounded-card border bg-fill-hover p-5 text-card-foreground">
    <span className="flex size-9 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <Icon name={icon} className="size-4" />
    </span>
    <div className="flex flex-1 flex-col gap-1">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
    <div>{action}</div>
  </div>
);

export const UseSampleButton = ({ size }: Pick<React.ComponentProps<typeof Button>, "size">) => {
  const workspace = useWorkspaceSlug();
  const mayUse = useMayCall(["dataSources", "connectSample"]);
  const open = useOpenConnectedSource();

  const connect = useMutation(
    orpc.dataSources.connectSample.mutationOptions({
      onSettled: async (connected) => {
        if (connected) {
          await open(connected.dataSource);
        }
      },
    }),
  );

  return (
    <Button
      variant="outline"
      size={size}
      disabled={!mayUse}
      loading={connect.isPending}
      onClick={() => {
        connect.mutate({ workspace });
      }}
    >
      Use the sample
    </Button>
  );
};

/**
 * A workspace's first source, offered while it has none. The sample stays when a database of the
 * workspace's own is connected later.
 */
export const ConnectChoice = () => {
  const workspace = useWorkspaceSlug();
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const open = useOpenConnectedSource();
  const [connecting, setConnecting] = useState(false);
  const form = appRegistry.dataSourceType;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChoiceCard
          icon="database"
          title={`Connect ${form?.title ?? "your database"}`}
          action={
            <Button
              disabled={!mayConnect || !form}
              onClick={() => {
                setConnecting(true);
              }}
            >
              Connect
            </Button>
          }
        >
          Every table becomes browsable and editable in place: rows are read live, never copied.
        </ChoiceCard>
        <ChoiceCard
          icon="layout-template"
          title="Use the sample database"
          action={
            sources.data.sample.available ? (
              <UseSampleButton />
            ) : (
              <p className="text-xs text-muted-foreground">This server has no sample database.</p>
            )
          }
        >
          Companies, people and deals in a database of this workspace&apos;s own, to try things on.
          It stays when you connect yours.
        </ChoiceCard>
      </div>
      {mayConnect ? null : (
        <AdminOnlyNote>Only workspace owners and admins can connect a database.</AdminOnlyNote>
      )}
      {mayConnect && form ? (
        <ConnectSourceDialog
          open={connecting}
          onOpenChange={setConnecting}
          onConnected={(dataSource) => {
            void open(dataSource);
          }}
        />
      ) : null}
    </div>
  );
};
