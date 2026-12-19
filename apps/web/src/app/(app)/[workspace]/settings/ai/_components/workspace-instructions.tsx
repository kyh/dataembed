"use client";

import type {
  WorkspacePluginDetail,
  WorkspacePluginSummary,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { orpc } from "#/orpc/client.ts";

import { AskToChange } from "./ask-to-change.tsx";

const INSTRUCTIONS_PLUGIN_ID = "ws-instructions";

const VERSION_NOTES = {
  everyone: "Everyone's: every member's agents get these.",
  mine: "Only your agents get these until an owner or admin saves them for everyone.",
  mine_over_everyone: "Your agents get your version; everyone else's get everyone's.",
} as const satisfies Record<WorkspacePluginSummary["version"], string | null>;

const ASK =
  "Change this workspace's standing instructions for agents (the ws-instructions plugin's instructions): ";

const InstructionsShown = ({ plugin }: { plugin: WorkspacePluginDetail | null }) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);
  const stored = plugin?.instructions ?? "";

  const share = useMutation(
    orpc.plugins.saveForEveryone.mutationOptions({
      onSuccess: ({ activityIds }) => {
        offerUndo("Instructions saved for everyone", activityIds);
      },
    }),
  );

  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({
      onSuccess: ({ activityIds }) => {
        offerUndo("Instructions reset", activityIds);
      },
    }),
  );

  const pending = share.isPending || reset.isPending;
  const ref = { pluginId: INSTRUCTIONS_PLUGIN_ID, workspace };
  const version = plugin?.version ?? null;
  const mine = version === "mine" || version === "mine_over_everyone";

  return (
    <div className="flex flex-col gap-3">
      {stored === "" ? (
        <p className="text-sm text-muted-foreground">
          None yet. Agents follow the app&apos;s own guide only.
        </p>
      ) : (
        <p className="rounded-md border bg-muted/40 p-3 text-sm whitespace-pre-wrap">{stored}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <AskToChange label="Ask the copilot to change them" prompt={ASK} />
        <span className="flex-1" />
        {mine ? (
          <JustMeChip
            label={version === "mine" ? "Just me" : "Mine over everyone's"}
            pending={pending}
            onReset={() => {
              reset.mutate(ref);
            }}
            onSaveForEveryone={
              mayShare
                ? () => {
                    share.mutate(ref);
                  }
                : undefined
            }
          />
        ) : null}
      </div>
      {version === null || VERSION_NOTES[version] === null ? null : (
        <p className="text-xs text-muted-foreground">{VERSION_NOTES[version]}</p>
      )}
    </div>
  );
};

const InstructionsOf = ({ plugin }: { plugin: WorkspacePluginSummary }) => {
  const workspace = useWorkspaceSlug();

  const read = readStateOf(
    useQuery(orpc.plugins.get.queryOptions({ input: { pluginId: plugin.id, workspace } })),
  );

  if (read.kind === "loading") {
    return <Skeleton className="h-36" />;
  }

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const { plugin: detail } = read.data;

  return detail.origin === "workspace" ? <InstructionsShown plugin={detail} /> : null;
};

/** The workspace's standing notes for agents: the `instructions` of one workspace plugin, layered like any other. */
export const WorkspaceInstructions = () => {
  const workspace = useWorkspaceSlug();
  const read = readStateOf(useQuery(orpc.plugins.list.queryOptions({ input: { workspace } })));

  if (read.kind === "loading") {
    return <Skeleton className="h-36" />;
  }

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const workspacePlugins = read.data.plugins.flatMap((plugin) =>
    plugin.origin === "workspace" ? [plugin] : [],
  );

  const plugin = workspacePlugins.find(({ id }) => id === INSTRUCTIONS_PLUGIN_ID) ?? null;

  const others = workspacePlugins.filter(
    ({ id, instructions }) => id !== INSTRUCTIONS_PLUGIN_ID && instructions !== null,
  );

  return (
    <div className="flex flex-col gap-3">
      {plugin === null ? <InstructionsShown plugin={null} /> : <InstructionsOf plugin={plugin} />}
      {others.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          Also from{" "}
          {others.map(({ id, name }, index) => (
            <span key={id}>
              {index > 0 ? ", " : null}
              <Link className="underline" href={pluginSettingsHref(workspace, id)}>
                {name}
              </Link>
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
};
