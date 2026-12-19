"use client";

import { salesWorkspace } from "@repo/contract/plugin/sales-workspace";
import { SETUP_KEYS } from "@repo/contract/plugin/template-setup";
import type { WorkspacePluginDetail } from "@repo/contract/plugin/workspace-plugin-schema";
import {
  previewPluginInput,
  workspacePluginCopyOf,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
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
    company: "companies",
    "company.name": "name",
    deal: "deals",
    "deal.amount": "amount",
  },
  manifest: salesWorkspace,
};

const parseDraft = (text: string) => {
  try {
    return previewPluginInput.safeParse(JSON.parse(text)).data;
  } catch {
    return null;
  }
};

const isTemplateDraft = (draft: ReturnType<typeof parseDraft>) =>
  draft !== null && draft !== undefined && SETUP_KEYS.some((key) => key in draft.manifest);

const descriptionOf = (reviewed: boolean, isTemplate: boolean) => {
  if (!reviewed) {
    return "Copy this JSON to share it, or paste a manifest and its bindings here. Preview checks the configuration without running it.";
  }

  return isTemplate
    ? "A template: installing it sets up the icons, fields and views it lists, and shows its pages to everyone."
    : "Check the data, actions, scripts and agent instructions before saving. Only you will see this version.";
};

const titleOf = (reviewed: boolean, plugin?: WorkspacePluginDetail) =>
  reviewed ? "Review resolved manifest" : (plugin?.name ?? "Import a plugin");

const sourceOf = (plugin?: WorkspacePluginDetail) =>
  JSON.stringify(plugin ? { manifest: workspacePluginCopyOf(plugin, plugin) } : example, null, 2);

const usePluginWrites = (plugin: WorkspacePluginDetail | undefined, close: () => void) => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const offerUndo = useUndo();
  const method = plugin ? "update" : "create";

  const install = useMutation(
    orpc.plugins.install.mutationOptions({
      onSuccess: ({ activityIds, plugin: saved }) => {
        close();
        offerUndo(`${saved.name} installed for everyone`, activityIds);
        router.push(pluginSettingsHref(workspace, saved.id));
      },
    }),
  );

  const save = useMutation(
    orpc.plugins[method].mutationOptions({
      onSuccess: ({ activityIds, plugin: saved }) => {
        close();
        offerUndo(`${saved.name} saved for you`, activityIds);

        if (!plugin) {
          router.push(pluginSettingsHref(workspace, saved.id));
        }
      },
    }),
  );

  return { install, maySave: useMayCall(["plugins", method]), save };
};

export const PluginEditor = ({ plugin }: { plugin?: WorkspacePluginDetail }) => {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const workspace = useWorkspaceSlug();
  const mayInstall = useMayCall(["plugins", "install"]);
  const preview = useMutation(orpc.plugins.preview.mutationOptions());

  const { install, maySave, save } = usePluginWrites(plugin, () => {
    setOpen(false);
  });

  const draft = parseDraft(text);
  const reviewed = preview.data;
  const shown = reviewed ? JSON.stringify(reviewed, null, 2) : text;
  const pending = preview.isPending || save.isPending || install.isPending;
  const error = preview.error ?? save.error ?? install.error;
  const valid = !!draft && (!plugin || draft.manifest.id === plugin.id);
  const isTemplate = !plugin && isTemplateDraft(draft);

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setText(sourceOf(plugin));
          preview.reset();
          save.reset();
          install.reset();
          setOpen(true);
        }}
      >
        {plugin ? "Manifest" : "Import plugin"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{titleOf(!!reviewed, plugin)}</DialogTitle>
            <DialogDescription>{descriptionOf(!!reviewed, isTemplate)}</DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label="Plugin JSON"
            className="h-[45vh] resize-none font-mono text-xs"
            spellCheck={false}
            readOnly={!!reviewed || pending || !maySave}
            value={shown}
            onChange={(event) => {
              setText(event.target.value);
              preview.reset();
            }}
          />
          {!valid && (
            <p role="alert">
              Use a JSON object with a manifest and optional bindings. Keep the current plugin ID
              when editing.
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error.message}
            </p>
          )}
          <DialogFooter>
            <CopyButton className="mr-auto" label="Copy plugin JSON" value={shown} />
            {reviewed ? (
              <>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => {
                    preview.reset();
                    save.reset();
                  }}
                >
                  Back
                </Button>
                <Button
                  disabled={pending || (isTemplate && !mayInstall)}
                  onClick={() => {
                    if (!isTemplate) {
                      save.mutate({ ...reviewed, workspace });
                    } else if (draft) {
                      install.mutate({ ...draft, workspace });
                    }
                  }}
                >
                  {isTemplate ? "Install for everyone" : "Save just for me"}
                </Button>
              </>
            ) : (
              maySave && (
                <Button
                  disabled={pending || !valid}
                  onClick={() => {
                    if (valid) {
                      preview.mutate({ ...draft, workspace });
                    }
                  }}
                >
                  Preview
                </Button>
              )
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
