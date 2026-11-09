"use client";

import { useMutation } from "@tanstack/react-query";
import {
  CodeIcon,
  LayoutTemplateIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UsersIcon,
} from "lucide-react";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import type {
  StoredPanel,
  WorkspacePluginDetail,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { JustMeChip } from "@/components/layout/customized-chip";
import { SettingsPanel, SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/client";

import { panelLabel } from "./plugin-contributions";
import { useSaveWorkspacePluginForEveryone } from "./plugin-mutations";

/** Every procedure the plugin's frames declare, once each: what they may call for whoever views them. */
const frameCallsOf = (plugin: WorkspacePluginDetail) => [
  ...new Set(plugin.panels.flatMap(({ body }) => (body.kind === "frame" ? body.calls : []))),
];

/** Whose version the viewer sees: everyone's, or their own (with Save for everyone and Reset). */
const AudienceControl = ({
  onReset,
  onSaveForEveryone,
  plugin,
}: {
  onReset: () => void;
  onSaveForEveryone: () => void;
  plugin: WorkspacePluginDetail;
}) => {
  const mayShare = useMayCall(["plugins", "saveForEveryone"]);
  return plugin.audience === "everyone" ? (
    <Badge variant="secondary">
      <UsersIcon data-icon="inline-start" />
      Everyone
    </Badge>
  ) : (
    <JustMeChip onReset={onReset} onSaveForEveryone={mayShare ? onSaveForEveryone : undefined} />
  );
};

/** What a stored panel can't do now, listed where it is in the manifest. */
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

/** A panel: where it goes, what draws it, and its spec or its frame's calls. */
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

/**
 * A plugin the workspace made: whose version the viewer sees, its panels, and what of them can't
 * work now. Its maker saves it for everyone (owners and admins), resets their own version, and an
 * admin deletes it. `onGone` takes over the page once it no longer exists for the viewer.
 */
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
  const reset = useMutation(
    orpc.plugins.reset.mutationOptions({
      onSuccess: ({ activityIds, plugin: after }) => {
        if (after === null) {
          alertDialog.close();
          onGone("Plugin removed");
        }
        offerUndo(
          after === null ? `${plugin.name} removed` : `${plugin.name} reset to everyone's`,
          activityIds,
        );
      },
    }),
  );
  const remove = useMutation(
    orpc.plugins.delete.mutationOptions({
      onSuccess: () => {
        alertDialog.close();
        onGone("Plugin deleted");
        toast.success(`${plugin.name} deleted`);
      },
    }),
  );

  const confirmSave = () => {
    const calls = frameCallsOf(plugin);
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
    });
  };
  const confirmReset = () => {
    if (plugin.overridesEveryone) {
      reset.mutate(ref);
      return;
    }
    alertDialog.open(`Remove ${plugin.name}?`, {
      action: {
        label: "Remove",
        onClick: async () => {
          await reset.mutateAsync(ref);
        },
        variant: "destructive",
      },
      description: "Only you have it, so resetting removes it. Undo brings it back.",
    });
  };
  const confirmDelete = () =>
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
    });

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
          <AudienceControl plugin={plugin} onReset={confirmReset} onSaveForEveryone={confirmSave} />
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
        {plugin.overridesEveryone ? (
          <span className="text-xs text-muted-foreground">
            You see your own version; everyone else sees everyone&apos;s.
          </span>
        ) : null}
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
