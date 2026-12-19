"use client";

import { scopeInfo } from "@repo/contract/access";
import type {
  WorkspacePluginDetail,
  WorkspacePluginSummary,
  WorkspaceSkill,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  workspacePluginCopyOf,
  workspacePluginManifestSchema,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Skeleton } from "@repo/ui/components/skeleton";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { useUndo } from "#/components/activity/use-undo.ts";
import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { orpc } from "#/orpc/client.ts";

import { AskToChange } from "./ask-to-change.tsx";

const SKILLS_PLUGIN_ID = "ws-skills";

const manifestOf = (plugin: WorkspacePluginDetail | null, skills: readonly WorkspaceSkill[]) =>
  plugin === null
    ? {
        description: "Procedures the copilot and connected agents follow, one task each.",
        icon: "list-checks",
        id: SKILLS_PLUGIN_ID,
        name: "Skills",
        skills: [...skills],
      }
    : { ...workspacePluginCopyOf(plugin, plugin), skills: [...skills] };

const ASK_NEW =
  "Add a skill for agents to this workspace (the ws-skills plugin): a procedure, one task, for ";

const VERSION_NOTES = {
  everyone: "Everyone's: every member's agents get these.",
  mine: "Only your agents get these until an owner or admin saves them for everyone.",
  mine_over_everyone: "Your agents get your version; everyone else's get everyone's.",
} as const satisfies Record<WorkspacePluginSummary["version"], string | null>;

const OwnSkills = ({ plugin }: { plugin: WorkspacePluginDetail | null }) => {
  const skills = plugin?.skills ?? [];
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayWrite = useMayCall(["plugins", "update"]);
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);

  const onWritten =
    (what: string) =>
    ({ activityIds }: { activityIds: readonly string[] }) => {
      offerUndo(what, activityIds);
    };

  const remove = useMutation(orpc.plugins.update.mutationOptions());

  const share = useMutation(
    orpc.plugins.saveForEveryone.mutationOptions({
      onSuccess: onWritten("Skills saved for everyone"),
    }),
  );

  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({ onSuccess: onWritten("Skills reset") }),
  );

  const version = plugin?.version ?? null;
  const mine = version === "mine" || version === "mine_over_everyone";
  const ref = { pluginId: SKILLS_PLUGIN_ID, workspace };
  const pending = [remove, share, reset].some(({ isPending }) => isPending);

  const keepsPlugin =
    skills.length > 1 || workspacePluginManifestSchema.safeParse(manifestOf(plugin, [])).success;

  return (
    <div className="flex flex-col gap-3">
      {skills.length === 0 ? null : (
        <ul className="flex flex-col divide-y rounded-md border">
          {skills.map((skill) => (
            <li key={skill.id} className="flex items-start gap-3 px-3 py-2.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm">{skill.id}</span>
                  <Badge variant="outline">{scopeInfo(skill.scope).label}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">{skill.description}</p>
              </div>
              {mayWrite ? (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending || (!keepsPlugin && version !== "mine")}
                    title={
                      !keepsPlugin && version !== "mine"
                        ? "The last skill goes with the Skills plugin: delete it in Plugins"
                        : undefined
                    }
                    onClick={() => {
                      const manifest = manifestOf(
                        plugin,
                        skills.filter(({ id }) => id !== skill.id),
                      );

                      if (keepsPlugin) {
                        remove.mutate(
                          { manifest, workspace },
                          { onSuccess: onWritten(`${skill.id} removed`) },
                        );
                      } else {
                        reset.mutate(ref);
                      }
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <AskToChange label="Ask the copilot for a skill" prompt={ASK_NEW} />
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

const OwnSkillsOf = ({ plugin }: { plugin: WorkspacePluginSummary }) => {
  const workspace = useWorkspaceSlug();

  const read = readStateOf(
    useQuery(orpc.plugins.get.queryOptions({ input: { pluginId: plugin.id, workspace } })),
  );

  if (read.kind === "loading") {
    return <Skeleton className="h-24" />;
  }

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const { plugin: detail } = read.data;

  return detail.origin === "workspace" ? <OwnSkills plugin={detail} /> : null;
};

/**
 * The workspace's own skills for agents: the `skills` of one workspace plugin, layered like any
 * other, with the skills other workspace plugins add listed beside them.
 */
export const WorkspaceSkills = () => {
  const workspace = useWorkspaceSlug();
  const read = readStateOf(useQuery(orpc.plugins.list.queryOptions({ input: { workspace } })));

  if (read.kind === "loading") {
    return <Skeleton className="h-24" />;
  }

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  const workspacePlugins = read.data.plugins.flatMap((plugin) =>
    plugin.origin === "workspace" ? [plugin] : [],
  );

  const plugin = workspacePlugins.find(({ id }) => id === SKILLS_PLUGIN_ID) ?? null;

  const others = workspacePlugins.filter(
    ({ id, skills }) => id !== SKILLS_PLUGIN_ID && skills.length > 0,
  );

  return (
    <div className="flex flex-col gap-3">
      {plugin === null ? <OwnSkills plugin={null} /> : <OwnSkillsOf plugin={plugin} />}
      {others.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">
          Also from{" "}
          {others.map(({ id, name, skills }, index) => (
            <span key={id}>
              {index > 0 ? ", " : null}
              <Link className="underline" href={pluginSettingsHref(workspace, id)}>
                {name}
              </Link>{" "}
              ({skills.map((skill) => skill.id).join(", ")})
            </span>
          ))}
          .
        </p>
      )}
    </div>
  );
};
