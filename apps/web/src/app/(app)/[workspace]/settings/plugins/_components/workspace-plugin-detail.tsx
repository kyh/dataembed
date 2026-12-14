"use client";

import { scopeInfo } from "@repo/contract/access";
import type {
  StoredPage,
  StoredPanel,
  WorkspacePluginDetail,
  WorkspacePluginVersion,
  WorkspaceProfile,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { freeCopyIdOf, workspacePluginCopyOf } from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CodeIcon,
  CopyIcon,
  LayoutTemplateIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import {
  SettingsBackLink,
  SettingsCard,
  SettingsPage,
} from "#/components/settings/settings-page.tsx";
import { orpc } from "#/orpc/client.ts";

import { ContributionRow } from "./contribution-row.tsx";
import { WorkspacePluginVersionBadge, workspacePluginVersionLabel } from "./plugin-badges.tsx";
import { panelLabel } from "./plugin-contributions.ts";
import { PluginEditor } from "./plugin-editor.tsx";
import { useSaveWorkspacePluginForEveryone } from "./plugin-mutations.ts";

const ACTION_TARGETS = {
  field: "On a field",
  object: "On an object",
  records: "On records",
  workspace: "Workspace",
} as const satisfies Record<WorkspacePluginDetail["actions"][number]["target"], string>;

const frameCallsOf = (plugin: WorkspacePluginDetail) => [
  ...new Set(
    [...plugin.pages, ...plugin.panels].flatMap(({ body }) =>
      body.kind === "frame" ? body.calls : [],
    ),
  ),
];

const VERSION_NOTES = {
  built_in:
    "Every workspace has it as it ships. Duplicate it to make a copy of your own to change.",
  everyone: null,
  mine: "Only you see it until an owner or admin saves it for everyone.",
  mine_over_everyone: "You see your own version; everyone else sees everyone's.",
} as const satisfies Record<WorkspacePluginVersion, string | null>;

const DuplicateButton = ({ plugin }: { plugin: WorkspacePluginDetail }) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const mayCreate = useMayCall(["plugins", "create"]);
  const listed = useQuery(orpc.plugins.list.queryOptions({ input: { workspace } })).data;

  const duplicate = useMutation(
    orpc.plugins.create.mutationOptions({
      onSuccess: ({ plugin: copy }) => {
        router.push(pluginSettingsHref(workspace, copy.id));
      },
    }),
  );

  if (!mayCreate) {
    return <WorkspacePluginVersionBadge version="built_in" />;
  }

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={listed === undefined || duplicate.isPending}
      onClick={() => {
        const taken = new Set(listed?.plugins.map(({ id }) => id));
        const id = freeCopyIdOf(plugin.id, taken);

        duplicate.mutate({
          manifest: workspacePluginCopyOf(plugin, { id, name: `${plugin.name} copy` }),
          workspace,
        });
      }}
    >
      <CopyIcon />
      Duplicate
    </Button>
  );
};

const VersionControl = ({
  onReset,
  onSaveForEveryone,
  pending,
  plugin,
}: {
  onReset: () => void;
  onSaveForEveryone: () => void;
  pending: boolean;
  plugin: WorkspacePluginDetail;
}) => {
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);
  const share = mayShare ? onSaveForEveryone : undefined;
  const { version } = plugin;

  switch (version) {
    case "built_in": {
      return <DuplicateButton plugin={plugin} />;
    }

    case "everyone": {
      return <WorkspacePluginVersionBadge version={version} />;
    }

    case "mine":
    case "mine_over_everyone": {
      return (
        <JustMeChip
          label={workspacePluginVersionLabel(version)}
          onReset={onReset}
          onSaveForEveryone={share}
          pending={pending}
        />
      );
    }

    default: {
      return version satisfies never;
    }
  }
};

const Diagnostics = ({ plugin }: { plugin: WorkspacePluginDetail }) =>
  plugin.diagnostics.length === 0 ? null : (
    <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
      <div className="flex min-w-0 flex-col gap-1">
        <span>Some contributions can&apos;t work as written. Ask the copilot to fix them:</span>
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {plugin.diagnostics.map(({ message, path }) => (
            <li key={`${path}:${message}`} className="[overflow-wrap:anywhere]">
              <code>{path}</code>: {message}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );

const PanelRow = ({ panel }: { panel: StoredPanel | StoredPage }) => (
  <ContributionRow
    icon={panel.icon}
    title={panel.title}
    badges={
      <>
        <Badge variant="secondary">{"place" in panel ? panelLabel(panel.place) : "Page"}</Badge>
        {"shortcut" in panel && panel.shortcut ? (
          <Badge variant="outline">{panel.shortcut}</Badge>
        ) : null}
        {panel.body.kind === "spec" ? (
          <Badge variant="outline">
            <LayoutTemplateIcon data-icon="inline-start" />
            Spec
          </Badge>
        ) : (
          <Badge variant="outline">
            <CodeIcon data-icon="inline-start" />
            Frame
          </Badge>
        )}
      </>
    }
    description={panel.description}
  >
    {panel.body.kind === "frame" ? (
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        Runs its own code, and may call{" "}
        {panel.body.calls.length === 0 ? "nothing" : panel.body.calls.join(", ")}.
      </p>
    ) : (
      <details className="text-xs">
        <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
          Spec
        </summary>
        <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-muted p-3 font-mono">
          {JSON.stringify(panel.body.spec, null, 2)}
        </pre>
      </details>
    )}
  </ContributionRow>
);

/** How a workspace plugin went for the viewer: removing their only version can be undone. */
export type PluginGone =
  | { activityIds: readonly string[]; kind: "removed"; name: string }
  | { kind: "deleted"; name: string };

const ProfileDetails = ({ profile }: { profile: WorkspaceProfile }) => (
  <div className="flex flex-col gap-1 text-xs text-muted-foreground">
    {profile.instructions === undefined ? null : (
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{profile.instructions}</p>
    )}
    {profile.skills === undefined || profile.skills.length === 0 ? null : (
      <p>Loads first: {profile.skills.join(", ")}</p>
    )}
    <p>
      MCP servers:{" "}
      {profile.mcpServers === undefined
        ? "all the workspace's"
        : profile.mcpServers.join(", ") || "none"}
    </p>
  </div>
);

/** `onGone` takes over the page once the plugin no longer exists for the viewer. */
export const WorkspacePluginPage = ({
  onGone,
  plugin,
}: {
  onGone: (gone: PluginGone) => void;
  plugin: WorkspacePluginDetail;
}) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayDelete = useMayCall(["plugins", "delete"]);
  const ref = { pluginId: plugin.id, workspace };
  const save = useSaveWorkspacePluginForEveryone();
  const [dialog, setDialog] = useState<AlertHandle | null>(null);

  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({
      onSuccess: (result) => {
        switch (result.kind) {
          case "removed": {
            onGone({ activityIds: result.activityIds, kind: "removed", name: plugin.name });
            break;
          }

          case "reverted": {
            offerUndo(`${plugin.name} reset to everyone's`, result.activityIds);
            break;
          }

          default: {
            result satisfies never;
          }
        }
      },
    }),
  );

  const remove = useMutation(
    orpc.plugins.delete.mutationOptions({
      onSuccess: () => {
        dialog?.close();
        onGone({ kind: "deleted", name: plugin.name });
      },
    }),
  );

  const confirmSave = () => {
    const calls = frameCallsOf(plugin);
    setDialog(
      alertDialog.open(`Save ${plugin.name} for everyone?`, {
        action: {
          label: "Save for everyone",
          onClick: async () => {
            await save.mutateAsync(ref);
          },
        },
        description:
          calls.length === 0
            ? "Everyone in the workspace gets this plugin."
            : `Everyone in the workspace gets this plugin. Its frames run their own code as whoever views them, and may call: ${calls.join(", ")}.`,
      }),
    );
  };

  const confirmDelete = () => {
    setDialog(
      alertDialog.open(`Delete ${plugin.name}?`, {
        action: {
          label: "Delete",
          onClick: async () => {
            await remove.mutateAsync(ref);
          },
          variant: "destructive",
        },
        description:
          "It goes for everyone, with every member's own version of it. This can't be undone.",
      }),
    );
  };

  return (
    <SettingsPage
      title={
        <span className="flex items-center gap-2">
          <SettingsBackLink href={settingsHref(workspace, "plugins")} label="All plugins" />
          <Icon name={plugin.icon} className="size-5" />
          {plugin.name}
        </span>
      }
      description={plugin.description}
      actions={
        <div className="flex items-center gap-2">
          <PluginEditor plugin={plugin} />
          <VersionControl
            plugin={plugin}
            pending={reset.isPending || save.isPending}
            onReset={() => {
              reset.mutate(ref);
            }}
            onSaveForEveryone={confirmSave}
          />
          {mayDelete && plugin.version !== "built_in" ? (
            <Button variant="destructive" size="sm" onClick={confirmDelete}>
              <Trash2Icon />
              Delete
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="-mt-3 flex flex-wrap items-center gap-2">
        <Badge variant="secondary">
          {plugin.version === "built_in" ? "Built in" : "Made in this workspace"}
        </Badge>
        {VERSION_NOTES[plugin.version] === null ? null : (
          <span className="text-xs text-muted-foreground">{VERSION_NOTES[plugin.version]}</span>
        )}
      </div>
      <Diagnostics plugin={plugin} />
      <SettingsCard
        title="What it adds"
        description="Sections on its pages, placed with Customize on each page, templates and themes, picked in Appearance, actions run from the command menu, records and fields, and instructions, skills and profiles for agents."
      >
        <ul className="flex flex-col divide-y">
          {plugin.instructions === null ? null : (
            <ContributionRow
              icon="message-square-text"
              title="Instructions"
              badges={<Badge variant="secondary">Agents</Badge>}
              description="Every copilot thread, job and connected agent of whoever sees this plugin gets them."
            >
              <p className="text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                {plugin.instructions}
              </p>
            </ContributionRow>
          )}
          {plugin.actions.map((action) => (
            <ContributionRow
              key={action.id}
              icon={action.icon}
              title={action.title}
              badges={
                <>
                  <Badge variant="secondary">Action</Badge>
                  <Badge variant="outline">{ACTION_TARGETS[action.target]}</Badge>
                </>
              }
              description={action.description}
            >
              <p className="font-mono text-xs text-muted-foreground">
                Calls {action.call.procedure}
                {action.objects === undefined ? null : ` · on ${action.objects.join(", ")}`}
              </p>
            </ContributionRow>
          ))}
          {plugin.skills.map((skill) => (
            <ContributionRow
              key={skill.id}
              icon="list-checks"
              title={skill.id}
              badges={
                <>
                  <Badge variant="secondary">Skill</Badge>
                  <Badge variant="outline">{scopeInfo(skill.scope).label}</Badge>
                </>
              }
              description={skill.description}
            >
              <p className="text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                {skill.body}
              </p>
            </ContributionRow>
          ))}
          {plugin.profiles.map((profile) => (
            <ContributionRow
              key={profile.id}
              icon="bot"
              title={profile.title}
              badges={
                <>
                  <Badge variant="secondary">Profile</Badge>
                  <Badge variant="outline" className="font-mono">
                    {plugin.id}/{profile.id}
                  </Badge>
                </>
              }
              description={profile.description}
            >
              <ProfileDetails profile={profile} />
            </ContributionRow>
          ))}
          {[...plugin.pages, ...plugin.panels].map((panel) => (
            <PanelRow key={panel.id} panel={panel} />
          ))}
          {plugin.templates.map((template) => (
            <ContributionRow
              key={template.id}
              icon="layers"
              title={template.title}
              badges={<Badge variant="secondary">Template</Badge>}
              description={template.description}
            />
          ))}
          {plugin.themes.map((theme) => (
            <ContributionRow
              key={theme.id}
              icon="palette"
              title={theme.title}
              badges={<Badge variant="secondary">Theme</Badge>}
              description={theme.description}
            />
          ))}
        </ul>
      </SettingsCard>
    </SettingsPage>
  );
};
