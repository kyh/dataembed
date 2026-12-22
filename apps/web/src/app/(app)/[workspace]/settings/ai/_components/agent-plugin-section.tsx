"use client";

import type {
  WorkspacePluginDetail,
  WorkspacePluginSummary,
  WorkspacePluginVersion,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ReactElement, ReactNode } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { orpc } from "#/orpc/client.ts";

const VERSION_NOTES = {
  everyone: "Everyone's: every member's agents get these.",
  mine: "Only your agents get these until an owner or admin saves them for everyone.",
  mine_over_everyone: "Your agents get your version; everyone else's get everyone's.",
} as const satisfies Record<WorkspacePluginVersion, string>;

const MINE_LABELS = {
  mine: "Just me",
  mine_over_everyone: "Mine over everyone's",
} as const satisfies Record<Exclude<WorkspacePluginVersion, "everyone">, string>;

/** The viewer's own version of a plugin, saved for everyone or reset, each with Undo naming it `what`. */
export const useOwnVersion = (pluginId: string, what: string) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const ref = { pluginId, workspace };

  const share = useMutation(
    orpc.plugins.saveForEveryone.mutationOptions({
      onSuccess: ({ activityIds }) => {
        offerUndo(`${what} saved for everyone`, activityIds);
      },
    }),
  );

  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({
      onSuccess: ({ activityIds }) => {
        offerUndo(`${what} reset`, activityIds);
      },
    }),
  );

  return {
    pending: share.isPending || reset.isPending,
    handleReset: () => {
      reset.mutate(ref);
    },
    handleSaveForEveryone: () => {
      share.mutate(ref);
    },
  };
};

/** Under what a plugin holds: how to change it (`action`), and whose version the viewer sees. */
export const AgentPluginFooter = ({
  action,
  own,
  pending,
  version,
}: {
  action: ReactNode;
  own: ReturnType<typeof useOwnVersion>;
  pending: boolean;
  /** Null before the plugin exists. */
  version: WorkspacePluginVersion | null;
}) => {
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {action}
        {version === null || version === "everyone" ? null : (
          <JustMeChip
            label={MINE_LABELS[version]}
            pending={pending}
            onReset={own.handleReset}
            onSaveForEveryone={mayShare ? own.handleSaveForEveryone : undefined}
          />
        )}
      </div>
      {version === null ? null : (
        <p className="text-xs text-muted-foreground">{VERSION_NOTES[version]}</p>
      )}
    </>
  );
};

type RenderPlugin = (plugin: WorkspacePluginDetail | null) => ReactElement;

const PluginRead = ({
  children,
  loading,
  pluginId,
}: {
  children: RenderPlugin;
  loading: ReactNode;
  pluginId: string;
}) => {
  const workspace = useWorkspaceSlug();

  const read = readStateOf(
    useQuery(orpc.plugins.get.queryOptions({ input: { pluginId, workspace } })),
  );

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={loading} />;
  }

  const { plugin } = read.data;

  return plugin.origin === "workspace" ? children(plugin) : null;
};

/**
 * What workspace plugins give agents of one kind: the plugin the workspace keeps its own in, drawn
 * by `children` (null before it exists), then links to the others that add some (`addsToo`).
 */
export const AgentPluginSection = ({
  addsToo,
  children,
  detailOf,
  pluginId,
  skeletonClassName,
}: {
  addsToo: (plugin: WorkspacePluginSummary) => boolean;
  children: RenderPlugin;
  /** Shown after another plugin's name. */
  detailOf?: (plugin: WorkspacePluginSummary) => string;
  pluginId: string;
  skeletonClassName: string;
}) => {
  const workspace = useWorkspaceSlug();
  const read = readStateOf(useQuery(orpc.plugins.list.queryOptions({ input: { workspace } })));
  const loading = <Skeleton className={skeletonClassName} />;

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={loading} />;
  }

  const plugins = read.data.plugins.flatMap((plugin) =>
    plugin.origin === "workspace" ? [plugin] : [],
  );

  const others = plugins.filter((plugin) => plugin.id !== pluginId && addsToo(plugin));

  return (
    <div className="flex flex-col gap-3">
      {plugins.some(({ id }) => id === pluginId) ? (
        <PluginRead loading={loading} pluginId={pluginId}>
          {children}
        </PluginRead>
      ) : (
        children(null)
      )}
      {others.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          Also from{" "}
          {others.map((plugin, index) => (
            <span key={plugin.id}>
              {index > 0 ? ", " : null}
              <Link className="underline" href={pluginSettingsHref(workspace, plugin.id)}>
                {plugin.name}
              </Link>
              {detailOf ? ` (${detailOf(plugin)})` : null}
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
};
