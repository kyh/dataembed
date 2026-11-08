"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";

import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { IconName } from "@repo/contract/icon";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { objectHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { orpc } from "@/orpc/client";
import { appRegistry } from "@/plugins/registry";

import { ConnectSourceDialog } from "./connect-source-dialog";

/**
 * Where a source's records are: its first object the sidebar lists, else its page in settings (a
 * database without tables, or one whose tables couldn't be read).
 */
const sourceHref = (workspace: string, objects: readonly CrmObject[], source: DataSource) => {
  const first = objects.find((object) => object.dataSourceId === source.id && isListed(object));
  return first
    ? objectHref(workspace, first.slug)
    : settingsHref(workspace, `data-sources/${encodeURIComponent(source.id)}`);
};

/**
 * Opens a source just connected where its records are (`sourceHref`). The objects are read
 * afresh: the write that made them may still be refreshing the cached list.
 */
const useOpenConnectedSource = () => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();
  return async (source: DataSource) => {
    let objects: CrmObject[] = [];
    try {
      ({ objects } = await queryClient.fetchQuery({
        ...orpc.objects.list.queryOptions({ input: { workspace } }),
        staleTime: 0,
      }));
    } catch {
      // Its page in settings says what there is.
    }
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
  <div className="flex flex-col gap-4 rounded-lg border bg-card p-5 text-card-foreground">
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

/** Gives the workspace the sample, then opens it at its first object; off for who may not. */
export const UseSampleButton = ({ size }: Pick<React.ComponentProps<typeof Button>, "size">) => {
  const workspace = useWorkspaceSlug();
  const mayUse = useMayCall(["dataSources", "createSample"]);
  const open = useOpenConnectedSource();
  // Pending until the sample's first object is open.
  const create = useMutation(
    orpc.dataSources.createSample.mutationOptions({
      onSuccess: ({ dataSource }) => open(dataSource),
    }),
  );
  return (
    <Button
      variant="outline"
      size={size}
      disabled={!mayUse}
      loading={create.isPending}
      onClick={() => create.mutate({ workspace })}
    >
      Use the sample
    </Button>
  );
};

/** Uses the sample, or opens it when the workspace has it; says why when it can't. */
const SampleAction = ({ available, sample }: { available: boolean; sample: DataSource | null }) => {
  const workspace = useWorkspaceSlug();
  const objects = useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace } }));
  if (sample) {
    return (
      <Link
        href={sourceHref(workspace, objects.data.objects, sample)}
        className={buttonVariants({ variant: "outline" })}
      >
        Open the sample
      </Link>
    );
  }
  if (!available) {
    return <p className="text-xs text-muted-foreground">This server has no sample database.</p>;
  }
  return <UseSampleButton />;
};

/**
 * The two ways a workspace gets data: connect its own Postgres (the connection form, in a
 * dialog), or use dataembed's sample, which stays when a database of its own is connected later.
 * Either way the new source opens at its first object. Only owners and admins connect; members
 * are told so. The page prefetches the data sources and objects, and settles the role.
 */
export const ConnectChoice = () => {
  const workspace = useWorkspaceSlug();
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const mayConnect = useMayCall(["dataSources", "create"]);
  const open = useOpenConnectedSource();
  const [connecting, setConnecting] = useState(false);
  const form = appRegistry.connectionForm;
  const sample = sources.data.dataSources.find((source) => source.sample !== null) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <ChoiceCard
          icon="database"
          title={`Connect ${form?.title ?? "your database"}`}
          action={
            <Button disabled={!mayConnect || !form} onClick={() => setConnecting(true)}>
              Connect
            </Button>
          }
        >
          Every table becomes browsable and editable in place: rows are read live, never copied.
        </ChoiceCard>
        <ChoiceCard
          icon="layout-template"
          title="Use the sample database"
          action={<SampleAction available={sources.data.sample.available} sample={sample} />}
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
