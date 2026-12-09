"use client";

import type {
  WorkspacePluginDetail,
  WorkspacePluginSummary,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  MAX_WORKSPACE_PLUGIN_INSTRUCTIONS,
  workspacePluginCopyOf,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Textarea } from "@repo/ui/components/textarea";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { orpc } from "#/orpc/client.ts";

const INSTRUCTIONS_PLUGIN_ID = "ws-instructions";

const manifestOf = (plugin: WorkspacePluginDetail | null, instructions: string) =>
  plugin === null
    ? {
        description: "Standing notes for the copilot and connected agents.",
        icon: "message-square-text",
        id: INSTRUCTIONS_PLUGIN_ID,
        instructions,
        name: "Instructions",
      }
    : { ...workspacePluginCopyOf(plugin, plugin), instructions };

const VERSION_NOTES = {
  built_in: null,
  everyone: "Everyone's: every member's agents get these.",
  mine: "Only your agents get these until an owner or admin saves them for everyone.",
  mine_over_everyone: "Your agents get your version; everyone else's get everyone's.",
} as const satisfies Record<WorkspacePluginSummary["version"], string | null>;

const InstructionsEditor = ({ plugin }: { plugin: WorkspacePluginDetail | null }) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayWrite = useMayCall(["plugins", "create"]);
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);
  const stored = plugin?.instructions ?? "";
  const [draft, setDraft] = useState(stored);
  const [shownStored, setShownStored] = useState(stored);

  if (stored !== shownStored) {
    setShownStored(stored);
    setDraft(stored);
  }

  const onWritten = ({ activityIds }: { activityIds: readonly string[] }) => {
    offerUndo("Instructions saved", activityIds);
  };

  const create = useMutation(orpc.plugins.create.mutationOptions({ onSuccess: onWritten }));
  const update = useMutation(orpc.plugins.update.mutationOptions({ onSuccess: onWritten }));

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

  const text = draft.trim();
  const pending = create.isPending || update.isPending || share.isPending || reset.isPending;
  const ref = { pluginId: INSTRUCTIONS_PLUGIN_ID, workspace };

  const save = (then?: () => void) => {
    const input = { manifest: manifestOf(plugin, text), workspace };
    const options = { onSuccess: then };

    if (plugin === null) {
      create.mutate(input, options);
    } else {
      update.mutate(input, options);
    }
  };

  const version = plugin?.version ?? null;
  const mine = version === "mine" || version === "mine_over_everyone";

  return (
    <div className="flex flex-col gap-3">
      <Textarea
        aria-label="Instructions"
        className="min-h-28"
        disabled={!mayWrite || pending}
        maxLength={MAX_WORKSPACE_PLUGIN_INSTRUCTIONS}
        placeholder="Deals are in USD. Call companies by their legal name. Answer in two lines."
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        {mayWrite ? (
          <Button
            size="sm"
            disabled={text === "" || text === stored || pending}
            onClick={() => {
              save();
            }}
          >
            Save
          </Button>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {draft.length.toLocaleString()} / {MAX_WORKSPACE_PLUGIN_INSTRUCTIONS.toLocaleString()}
        </span>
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
                    if (text !== "" && text !== stored) {
                      save(() => {
                        share.mutate(ref);
                      });

                      return;
                    }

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

  return detail.origin === "workspace" ? <InstructionsEditor plugin={detail} /> : null;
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
      {plugin === null ? <InstructionsEditor plugin={null} /> : <InstructionsOf plugin={plugin} />}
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
