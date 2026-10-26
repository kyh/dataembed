"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";

import type { Workspace } from "@repo/contract/workspace/workspace-contract";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { isAdminRole } from "@/lib/workspace-role";
import { orpc } from "@/orpc/react";

import { MAX_WORKSPACE_NAME_LENGTH } from "./create-workspace-dialog";
import { DeleteWorkspaceDialog } from "./delete-workspace-dialog";
import { useRenameWorkspace } from "./use-workspace-mutations";

const RenameForm = ({ workspace }: { workspace: Workspace }) => {
  const id = useId();
  const [name, setName] = useState(workspace.name);
  const rename = useRenameWorkspace(workspace.id);
  const trimmed = name.trim();

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    rename.mutate(trimmed, {
      onError: (error) => toast.error(error.message),
      onSuccess: () => toast.success("Workspace renamed"),
    });
  };

  return (
    <form className="flex flex-col gap-4 rounded-lg border p-4" onSubmit={handleSubmit}>
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor={id}>Workspace name</FieldLabel>
          <Input
            id={id}
            value={name}
            required
            maxLength={MAX_WORKSPACE_NAME_LENGTH}
            autoComplete="off"
            className="max-w-sm"
            onChange={(event) => setName(event.target.value)}
          />
          <FieldDescription>Shown in the sidebar and in invitations.</FieldDescription>
        </Field>
      </FieldGroup>
      <div>
        <Button
          type="submit"
          size="sm"
          disabled={trimmed.length === 0 || trimmed === workspace.name}
          loading={rename.isPending}
        >
          Save
        </Button>
      </div>
    </form>
  );
};

const ReadOnlyName = ({ workspace }: { workspace: Workspace }) => (
  <div className="flex flex-col gap-3 rounded-lg border p-4">
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">Workspace name</span>
      <span className="text-sm">{workspace.name}</span>
    </div>
    <AdminOnlyNote>Only owners and admins can rename the workspace.</AdminOnlyNote>
  </div>
);

const DangerZone = ({ workspace }: { workspace: Workspace }) => {
  const [deleting, setDeleting] = useState(false);
  return (
    <section
      aria-labelledby="delete-workspace"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 p-4"
    >
      <div className="min-w-0">
        <h3 id="delete-workspace" className="font-medium">
          Delete workspace
        </h3>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">
          Removes {workspace.name} for everyone: its members, invitations, API keys, views and the
          records stored in it. Connected databases aren&apos;t touched.
        </p>
      </div>
      <Button type="button" variant="destructive" size="sm" onClick={() => setDeleting(true)}>
        Delete workspace
      </Button>
      <DeleteWorkspaceDialog open={deleting} onOpenChange={setDeleting} workspace={workspace} />
    </section>
  );
};

/**
 * The workspace's general settings: its name (owners and admins rename it; members read it) and,
 * for owners only, deleting it.
 */
export const WorkspaceGeneral = () => {
  const { workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions()).data;
  return (
    <SettingsSection
      title="General"
      description={
        workspace.role === "owner"
          ? "The workspace's name, and deleting it."
          : "The workspace's name."
      }
    >
      {isAdminRole(workspace.role) ? (
        // Keyed by the saved name, so the field starts over from it after a rename elsewhere.
        <RenameForm key={workspace.name} workspace={workspace} />
      ) : (
        <ReadOnlyName workspace={workspace} />
      )}
      {workspace.role === "owner" ? <DangerZone workspace={workspace} /> : null}
    </SettingsSection>
  );
};
