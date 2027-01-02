"use client";

import type { DataSource, DemoSummary } from "@repo/contract/data-source/data-source-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { dataSourceSettingsHref } from "@repo/contract/workspace/workspace-paths";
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

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { CHOICE_TILE, ChoiceFace } from "#/components/views/choice-tile.tsx";
import { viewsHref } from "#/components/views/data-param.ts";
import { orpc } from "#/orpc/client.ts";

import { useSourceForms } from "./connect-source-dialog.tsx";

const sourceHref = (workspace: string, objects: readonly DataObject[], source: DataSource) => {
  const first = objects.find((object) => object.dataSourceId === source.id && isListed(object));

  return first ? viewsHref(workspace, first.slug) : dataSourceSettingsHref(workspace, source.id);
};

/** Opens a source just connected: the views of its first object, else its page in settings. */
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
        render={<Button variant="secondary" size={size} loading={connect.isPending} />}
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
 * A workspace's first source, offered while it has none: its own database, or a demo, which stays
 * when one is connected later. `onConnect`: opens the connect dialog.
 */
export const ConnectChoice = ({ onConnect }: { onConnect: () => void }) => {
  const workspace = useWorkspaceSlug();
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const mayUseDemo = useMayCall(["dataSources", "connectDemo"]);
  const { choices, resolve } = useSourceForms();
  const connect = useConnectDemo();
  const { demos } = sources.data;

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-center gap-4 raised p-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-(--control-radius) bg-fill-hover text-muted-foreground">
          <Icon name="database" className="size-4" />
        </span>
        <div className="min-w-52 flex-1">
          <h2 className="text-(length:--ui-text) font-medium">
            Connect {resolve(null)?.title ?? "your database"}
          </h2>
          <p className="text-xs text-muted-foreground">Your tables are read live, never copied.</p>
        </div>
        <Button disabled={!mayConnect || choices.length === 0} onClick={onConnect}>
          Connect
        </Button>
      </div>
      {demos.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <h2 className="text-xs font-medium text-muted-foreground">Or start with a demo</h2>
          <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {demos.map((demo) => (
              <li key={demo.id}>
                <button
                  type="button"
                  aria-busy={connect.isPending && connect.variables.demo === demo.id}
                  disabled={!mayUseDemo || connect.isPending}
                  className={CHOICE_TILE}
                  onClick={() => {
                    connect.mutate({ demo: demo.id, workspace });
                  }}
                >
                  <ChoiceFace
                    description={demo.description}
                    icon={demo.icon}
                    pending={connect.isPending && connect.variables.demo === demo.id}
                    title={demo.title}
                  />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {mayConnect ? null : (
        <AdminOnlyNote>Only workspace owners and admins can connect a database.</AdminOnlyNote>
      )}
    </div>
  );
};
