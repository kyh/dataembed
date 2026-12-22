"use client";

import type { DataSource, DemoSummary } from "@repo/contract/data-source/data-source-schema";
import type { IconName } from "@repo/contract/icon";
import type { DataObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { dataSourceSettingsHref, objectHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ChevronDownIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { orpc } from "#/orpc/client.ts";

import { useSourceForms } from "./connect-source-dialog.tsx";

const sourceHref = (workspace: string, objects: readonly DataObject[], source: DataSource) => {
  const first = objects.find((object) => object.dataSourceId === source.id && isListed(object));

  return first ? objectHref(workspace, first.slug) : dataSourceSettingsHref(workspace, source.id);
};

/** Opens a source just connected: its first object, else its page in settings. */
export const useOpenConnectedSource = () => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();

  return async (source: DataSource) => {
    const listed = await queryClient
      .query(orpc.objects.list.queryOptions({ input: { workspace } }))
      .catch(() => null);

    const objects: DataObject[] = listed?.objects ?? [];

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

const useConnectDemo = () => {
  const open = useOpenConnectedSource();

  return useMutation(
    orpc.dataSources.connectDemo.mutationOptions({
      onSettled: async (connected) => {
        if (connected) {
          await open(connected.dataSource);
        }
      },
    }),
  );
};

/** A menu of the server's demos: each builds a database of the workspace's own, with its template. */
export const TryDemoMenu = ({
  demos,
  size,
}: Pick<React.ComponentProps<typeof Button>, "size"> & { demos: readonly DemoSummary[] }) => {
  const workspace = useWorkspaceSlug();
  const mayUse = useMayCall(["dataSources", "connectDemo"]);
  const connect = useConnectDemo();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!mayUse}
        render={<Button variant="outline" size={size} loading={connect.isPending} />}
      >
        Try a demo
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {demos.map((demo) => (
          <DropdownMenuItem
            key={demo.id}
            className="items-start"
            onClick={() => {
              connect.mutate({ demo: demo.id, workspace });
            }}
          >
            <Icon name={demo.icon} className="mt-0.5" />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{demo.title}</span>
              <span className="text-xs text-muted-foreground">{demo.description}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/**
 * A workspace's first source, offered while it has none. A demo stays when a database of the
 * workspace's own is connected later. `onConnect`: opens the connect dialog.
 */
export const ConnectChoice = ({ onConnect }: { onConnect: () => void }) => {
  const workspace = useWorkspaceSlug();
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const { choices, resolve } = useSourceForms();
  const { demos } = sources.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChoiceCard
          icon="database"
          title={`Connect ${resolve(null)?.title ?? "your database"}`}
          action={
            <Button disabled={!mayConnect || choices.length === 0} onClick={onConnect}>
              Connect
            </Button>
          }
        >
          Every table becomes browsable and editable in place: rows are read live, never copied.
        </ChoiceCard>
        <ChoiceCard
          icon="layout-template"
          title="Try a demo"
          action={
            demos.length > 0 ? (
              <TryDemoMenu demos={demos} />
            ) : (
              <p className="text-xs text-muted-foreground">This server has no demo databases.</p>
            )
          }
        >
          A support desk, an online shop, a sales pipeline or a fund&apos;s dealflow, in a database
          of this workspace&apos;s own, set up with its template. It stays when you connect yours.
        </ChoiceCard>
      </div>
      {mayConnect ? null : (
        <AdminOnlyNote>Only workspace owners and admins can connect a database.</AdminOnlyNote>
      )}
    </div>
  );
};
