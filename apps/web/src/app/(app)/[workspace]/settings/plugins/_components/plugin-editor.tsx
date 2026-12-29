"use client";

import { projectsWorkspace } from "@repo/contract/plugin/projects-workspace";
import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";
import {
  previewPluginInput,
  workspacePluginCopyOf,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { Textarea } from "@repo/ui/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { CopyButton } from "#/components/app/code-snippet.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

const example = {
  bindings: {
    developer: "developers",
    "developer.name": "name",
    project: "projects",
    "project.capacity": "capacity_mw",
  },
  manifest: projectsWorkspace,
};

const parseDraft = (text: string) => {
  try {
    return previewPluginInput.safeParse(JSON.parse(text)).data;
  } catch {
    return null;
  }
};

const descriptionOf = (reviewed: boolean) =>
  reviewed
    ? "Check the data, actions, scripts and agent instructions before saving. Only you will see this version."
    : "Copy this JSON to share it, or paste a manifest and its bindings here. Preview checks the configuration without running it. A whole workspace's setup imports from Settings, General.";

const titleOf = (reviewed: boolean, plugin?: WorkspacePluginDetail) =>
  reviewed ? "Review resolved manifest" : (plugin?.name ?? "Import a plugin");

const sourceOf = (plugin?: WorkspacePluginDetail) =>
  JSON.stringify(plugin ? { manifest: workspacePluginCopyOf(plugin, plugin) } : example, null, 2);

const usePluginWrites = (plugin: WorkspacePluginDetail | undefined, close: () => void) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const offerUndo = useUndo();
  const method = plugin ? "update" : "create";

  const save = useMutation(
    orpc.plugins[method].mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ activityIds, plugin: saved }) => {
        close();
        offerUndo(`${saved.name} saved for you`, activityIds);

        if (!plugin) {
          router.push(pluginSettingsHref(workspace, saved.id));
        }
      },
    }),
  );

  return { maySave: useMayCall(["plugins", method]), save };
};

export const PluginEditor = ({ plugin }: { plugin?: WorkspacePluginDetail }) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const workspace = useWorkspaceSlug();

  const preview = useMutation(
    orpc.plugins.preview.mutationOptions({ meta: { errorToast: false } }),
  );

  const { maySave, save } = usePluginWrites(plugin, () => {
    setOpen(false);
    preview.reset();
  });

  const draft = parseDraft(text);
  const reviewed = preview.data;
  const shown = reviewed ? JSON.stringify(reviewed, null, 2) : text;
  const pending = preview.isPending || save.isPending;
  const error = preview.error ?? save.error;
  const valid = !!draft && (!plugin || draft.manifest.id === plugin.id);

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setText(sourceOf(plugin));
          setOpen(true);
        }}
      >
        {plugin ? "Manifest" : "Import plugin"}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        busy={save.isPending}
        className="sm:max-w-2xl"
        onClose={() => {
          preview.reset();
          save.reset();
        }}
        onSubmit={() => {
          if (reviewed) {
            save.mutate({ ...reviewed, workspace });
          } else if (valid) {
            preview.mutate({ ...draft, workspace });
          }
        }}
        title={titleOf(!!reviewed, plugin)}
        description={descriptionOf(!!reviewed)}
        footer={
          <>
            <CopyButton className="mr-auto" label="Copy plugin JSON" value={shown} />
            {reviewed ? (
              <Button
                type="button"
                variant="secondary"
                disabled={save.isPending}
                onClick={() => {
                  preview.reset();
                  save.reset();
                }}
              >
                Back
              </Button>
            ) : null}
            {maySave ? (
              <Button type="submit" disabled={!valid} loading={pending}>
                {reviewed ? "Save just for me" : "Preview"}
              </Button>
            ) : null}
          </>
        }
      >
        <Textarea
          aria-label="Plugin JSON"
          variant="code"
          className="h-[45vh] resize-none"
          spellCheck={false}
          readOnly={!!reviewed || pending || !maySave}
          value={shown}
          onChange={(event) => {
            setText(event.target.value);
            preview.reset();
          }}
        />
        {valid ? null : (
          <FieldError>
            Use a JSON object with a manifest and optional bindings. Keep the current plugin ID when
            editing.
          </FieldError>
        )}
        {error ? <FieldError>{error.message}</FieldError> : null}
      </FormDialog>
    </>
  );
};
