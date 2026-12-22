"use client";

import { scopeInfo } from "@repo/contract/access";
import type {
  WorkspacePluginDetail,
  WorkspaceSkill,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  workspacePluginCopyOf,
  workspacePluginManifestSchema,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { useMutation } from "@tanstack/react-query";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import { AgentPluginFooter, AgentPluginSection, useOwnVersion } from "./agent-plugin-section.tsx";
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

const OwnSkills = ({ plugin }: { plugin: WorkspacePluginDetail | null }) => {
  const skills = plugin?.skills ?? [];
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayWrite = useMayCall(["plugins", "update"]);
  const own = useOwnVersion(SKILLS_PLUGIN_ID, "Skills");
  const remove = useMutation(orpc.plugins.update.mutationOptions());
  const version = plugin?.version ?? null;
  const pending = remove.isPending || own.pending;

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
                          {
                            onSuccess: ({ activityIds }) => {
                              offerUndo(`${skill.id} removed`, activityIds);
                            },
                          },
                        );
                      } else {
                        own.handleReset();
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
      <AgentPluginFooter
        action={<AskToChange label="Ask the copilot for a skill" prompt={ASK_NEW} />}
        own={own}
        pending={pending}
        version={version}
      />
    </div>
  );
};

/** The workspace's own skills for agents: one workspace plugin's `skills`. */
export const WorkspaceSkills = () => (
  <AgentPluginSection
    addsToo={({ skills }) => skills.length > 0}
    detailOf={({ skills }) => skills.map(({ id }) => id).join(", ")}
    pluginId={SKILLS_PLUGIN_ID}
    skeletonClassName="h-24"
  >
    {(plugin) => <OwnSkills plugin={plugin} />}
  </AgentPluginSection>
);
