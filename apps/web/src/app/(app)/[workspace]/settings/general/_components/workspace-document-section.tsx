"use client";

import { mayCall } from "@repo/contract/procedure-access";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { FieldError } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { Textarea } from "@repo/ui/components/textarea";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { UploadIcon } from "lucide-react";
import { useState } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { downloadBlob, exportFileName } from "#/lib/export-rows.ts";
import { orpc } from "#/orpc/client.ts";

import { installInputOf } from "./workspace-document.ts";

const ImportDialog = ({
  onOpenChange,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const [text, setText] = useState("");
  const input = installInputOf(text);

  const read = useMutation({
    gcTime: 0,
    meta: { errorToast: false },
    mutationFn: async (file: File) => await file.text(),
    onSuccess: (content) => {
      setText(content);
      install.reset();
    },
  });

  const install = useMutation(
    orpc.workspaces.install.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ activityIds }) => {
        onOpenChange(false);
        setText("");
        offerUndo("Workspace setup installed for everyone", activityIds);
      },
    }),
  );

  const error = read.error ?? install.error;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={install.isPending}
      className="sm:max-w-2xl"
      onClose={() => {
        setText("");
        read.reset();
        install.reset();
      }}
      onSubmit={() => {
        if (input !== null) {
          install.mutate({ ...input, workspace });
        }
      }}
      title="Import a workspace setup"
      description="Paste an exported setup, or a template with its bindings. Installing applies it for everyone: what it names is replaced and the rest is kept. Undo takes back all but the views it adds."
      submit={
        <Button type="submit" disabled={input === null} loading={install.isPending}>
          Install for everyone
        </Button>
      }
    >
      <label
        className={buttonVariants({
          className: "justify-self-start",
          size: "sm",
          variant: "outline",
        })}
        data-disabled={read.isPending || install.isPending ? "" : undefined}
      >
        <UploadIcon />
        Choose a file
        <input
          type="file"
          accept="application/json,.json"
          className="sr-only"
          disabled={read.isPending || install.isPending}
          onChange={(event) => {
            const [file] = event.currentTarget.files ?? [];
            event.currentTarget.value = "";

            if (file) {
              read.mutate(file);
            }
          }}
        />
      </label>
      <Textarea
        aria-label="Setup JSON"
        className="h-[40vh] resize-none font-mono text-xs"
        spellCheck={false}
        readOnly={install.isPending}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          read.reset();
          install.reset();
        }}
      />
      {text !== "" && input === null ? (
        <FieldError>Use the JSON an export wrote, or {"{ document, bindings }"}.</FieldError>
      ) : null}
      {error ? <FieldError>{error.message}</FieldError> : null}
    </FormDialog>
  );
};

export const WorkspaceDocumentSection = ({
  workspace,
}: {
  workspace: WorkspaceSummary["workspace"];
}) => {
  const slug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [importing, setImporting] = useState(false);
  const mayInstall = mayCall(["workspaces", "install"], workspace.role);

  const exported = useMutation({
    mutationFn: async () =>
      await queryClient.query(
        orpc.workspaces.export.queryOptions({ input: { workspace: slug }, staleTime: 0 }),
      ),
    onSuccess: (document) => {
      downloadBlob(
        new Blob([JSON.stringify(document, null, 2)], { type: "application/json" }),
        exportFileName(`${workspace.name} setup`, "json", new Date()),
      );
    },
  });

  return (
    <section
      aria-labelledby="workspace-setup"
      className="flex min-h-14 flex-wrap items-center justify-between gap-3 rounded-card border bg-fill-hover px-4 py-2.5"
    >
      <div className="min-w-0">
        <h3 id="workspace-setup" className="text-(length:--ui-text) font-medium">
          Workspace setup
        </h3>
        <p className="mt-0.5 max-w-xl text-xs text-subtle-foreground">
          Everyone&apos;s object and field settings, views, page arrangements, theme and workspace
          plugins as one JSON file, to copy this setup to another workspace. No records.
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          loading={exported.isPending}
          onClick={() => {
            exported.mutate();
          }}
        >
          Export
        </Button>
        {mayInstall ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setImporting(true);
            }}
          >
            Import
          </Button>
        ) : null}
      </div>
      {mayInstall ? <ImportDialog open={importing} onOpenChange={setImporting} /> : null}
    </section>
  );
};
