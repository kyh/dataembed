"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CodeIcon, LayoutTemplateIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import type { AlertHandle } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import type {
  StoredPanel,
  WorkspacePluginDetail,
  WorkspacePluginVersion,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { JustMeChip } from "@/components/layout/customized-chip";
import { SettingsPanel, SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/client";

import { WorkspacePluginVersionBadge, workspacePluginVersionLabel } from "./plugin-badges";
import { panelLabel } from "./plugin-contributions";
import { useSaveWorkspacePluginForEveryone } from "./plugin-mutations";

const frameCallsOf = (plugin: WorkspacePluginDetail) => [
  ...new Set(plugin.panels.flatMap(({ body }) => (body.kind === "frame" ? body.calls : []))),
];

const VERSION_NOTES = {
  everyone: null,
  mine: "Only you see it until an owner or admin saves it for everyone.",
  mine_over_everyone: "You see your own version; everyone else sees everyone's.",
} as const satisfies Record<WorkspacePluginVersion, string | null>;

const VersionControl = ({
  onRemove,
  onRevert,
  onSaveForEveryone,
  pending,
  version,
}: {
  onRemove: () => void;
  onRevert: () => void;
  onSaveForEveryone: () => void;
  pending: boolean;
  version: WorkspacePluginVersion;
}) => {
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);
  const share = mayShare ? onSaveForEveryone : undefined;
  switch (version) {
    case "everyone": {
      return <WorkspacePluginVersionBadge version={version} />;
    }
    case "mine": {
      return (
        <JustMeChip
          label={workspacePluginVersionLabel(version)}
          onReset={onRemove}
          onSaveForEveryone={share}
          pending={pending}
        />
      );
    }
    case "mine_over_everyone": {
      return (
        <JustMeChip
          label={workspacePluginVersionLabel(version)}
          onReset={onRevert}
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
        <span>Some of its panels can&apos;t work as written. Ask the copilot to fix them:</span>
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

const PanelRow = ({ panel }: { panel: StoredPanel }) => (
  <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
    <Icon name={panel.icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{panel.title}</span>
        <Badge variant="secondary">{panelLabel(panel.slot)}</Badge>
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
      </div>
      {panel.description ? (
        <p className="text-sm text-muted-foreground">{panel.description}</p>
      ) : null}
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
    </div>
  </li>
);

/** `onGone` takes over the page once the plugin no longer exists for the viewer. */
export const WorkspacePluginPage = ({
  onGone,
  plugin,
}: {
  onGone: (title: string) => void;
  plugin: WorkspacePluginDetail;
}) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayDelete = useMayCall(["plugins", "delete"]);
  const ref = { pluginId: plugin.id, workspace };
  const save = useSaveWorkspacePluginForEveryone();
  // Opening one dialog replaces another, so only the last one opened can still be shown.
  const [dialog, setDialog] = useState<AlertHandle | null>(null);
  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({
      onSuccess: (result) => {
        switch (result.kind) {
          case "removed": {
            dialog?.close();
            onGone("Plugin removed");
            offerUndo(`${plugin.name} removed`, result.activityIds);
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
        onGone("Plugin deleted");
        toast.success(`${plugin.name} deleted`);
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
            ? "Everyone in the workspace gets its sections."
            : `Everyone in the workspace gets its sections. Its frames run their own code as whoever views them, and may call: ${calls.join(", ")}.`,
      }),
    );
  };
  const confirmRemove = () => {
    setDialog(
      alertDialog.open(`Remove ${plugin.name}?`, {
        action: {
          label: "Remove",
          onClick: async () => {
            await reset.mutateAsync(ref);
          },
          variant: "destructive",
        },
        description: "Only you have it, so resetting removes it. Undo brings it back.",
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
    <SettingsSection
      title={
        <span className="flex items-center gap-2">
          <Icon name={plugin.icon} className="size-5" />
          {plugin.name}
        </span>
      }
      description={plugin.description}
      actions={
        <div className="flex items-center gap-2">
          <VersionControl
            version={plugin.version}
            pending={reset.isPending || save.isPending}
            onRemove={confirmRemove}
            onRevert={() => reset.mutate(ref)}
            onSaveForEveryone={confirmSave}
          />
          {mayDelete ? (
            <Button variant="destructive" size="sm" onClick={confirmDelete}>
              <Trash2Icon />
              Delete
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="-mt-3 flex flex-wrap items-center gap-2">
        <Badge variant="secondary">Made in this workspace</Badge>
        {VERSION_NOTES[plugin.version] === null ? null : (
          <span className="text-xs text-muted-foreground">{VERSION_NOTES[plugin.version]}</span>
        )}
      </div>
      <Diagnostics plugin={plugin} />
      <SettingsPanel
        title="What it adds"
        description="Sections on its pages. Place, hide or move them with Customize on each page."
      >
        <ul className="flex flex-col divide-y">
          {plugin.panels.map((panel) => (
            <PanelRow key={panel.id} panel={panel} />
          ))}
        </ul>
      </SettingsPanel>
    </SettingsSection>
  );
};
