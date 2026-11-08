"use client";

import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";
import { toast } from "@repo/ui/components/sonner";

import { collapseDisplayText, workspaceNameProblem } from "@repo/contract/workspace/display-name";
import type { Workspace } from "@repo/contract/workspace/workspace-schema";
import { mayCall } from "@repo/contract/procedure-access";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/client";

import { DeleteWorkspaceDialog } from "./delete-workspace-dialog";
import { useFocusHeadingWhenControlsGo } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";
import { useRenameWorkspace } from "./use-workspace-mutations";
import { WORKSPACE_NAME_TOO_LONG } from "./workspace-name";

/**
 * Renames the workspace. The field holds the saved name until the person edits it (and again
 * once their edit is saved), so a rename from elsewhere shows up without remounting the form,
 * which would drop focus.
 */
const RenameForm = ({
  headingRef,
  workspace,
}: {
  headingRef: HeadingRef;
  workspace: Workspace;
}) => {
  const id = useId();
  const slug = useWorkspaceSlug();
  const inputRef = useRef<HTMLInputElement>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const rename = useRenameWorkspace(headingRef);
  const name = edited ?? workspace.name;
  // Saved as the server stores it: whitespace runs collapsed, ends trimmed.
  const normalized = collapseDisplayText(name);
  const problem = workspaceNameProblem(normalized);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (problem !== null) {
      return;
    }
    rename.mutate(
      { name: normalized, workspace: slug },
      {
        onSettled: () => {
          // Save is disabled while saving, which drops its focus; give it back to the field.
          if (document.activeElement === null || document.activeElement === document.body) {
            inputRef.current?.focus();
          }
        },
        onSuccess: () => {
          setEdited(null);
          toast.success("Workspace renamed");
        },
      },
    );
  };

  return (
    <form className="flex flex-col gap-4 rounded-lg border p-4" onSubmit={handleSubmit}>
      <FieldGroup className="gap-4">
        <Field data-invalid={problem === "too-long"}>
          <FieldLabel htmlFor={id}>Workspace name</FieldLabel>
          <Input
            ref={inputRef}
            id={id}
            value={name}
            required
            aria-invalid={problem === "too-long"}
            autoComplete="off"
            className="max-w-sm"
            onChange={(event) => setEdited(event.target.value)}
          />
          {problem === "too-long" ? (
            <FieldError>{WORKSPACE_NAME_TOO_LONG}</FieldError>
          ) : (
            <FieldDescription>Shown in the sidebar and in invitations.</FieldDescription>
          )}
        </Field>
      </FieldGroup>
      <div>
        <Button
          type="submit"
          size="sm"
          disabled={problem !== null || normalized === workspace.name}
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
      <span className="text-sm [overflow-wrap:anywhere]">{workspace.name}</span>
    </div>
    <AdminOnlyNote>Only owners and admins can rename the workspace.</AdminOnlyNote>
  </div>
);

const DangerZone = ({
  headingRef,
  workspace,
}: {
  headingRef: HeadingRef;
  workspace: Workspace;
}) => {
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
        <p className="mt-1 max-w-xl text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Removes {workspace.name} for everyone: its members, invitations, API keys, views and the
          records stored in it. Connected databases aren&apos;t touched.
        </p>
      </div>
      <Button type="button" variant="destructive" size="sm" onClick={() => setDeleting(true)}>
        Delete workspace
      </Button>
      <DeleteWorkspaceDialog
        headingRef={headingRef}
        open={deleting}
        onOpenChange={setDeleting}
        workspace={workspace}
      />
    </section>
  );
};

/**
 * The workspace's general settings: its name (owners and admins rename it; members read it) and,
 * for owners only, deleting it.
 */
export const WorkspaceGeneral = () => {
  const slug = useWorkspaceSlug();
  const { workspace } = useSuspenseQuery(
    orpc.workspace.get.queryOptions({ input: { workspace: slug } }),
  ).data;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mayRename = mayCall(["workspace", "rename"], workspace.role);
  const mayDelete = mayCall(["workspace", "delete"], workspace.role);
  // A refused rename re-reads the viewer's role; the form may go with focus in it.
  useFocusHeadingWhenControlsGo(headingRef, mayRename);
  return (
    <SettingsSection
      headingRef={headingRef}
      title="General"
      description={mayDelete ? "The workspace's name, and deleting it." : "The workspace's name."}
    >
      {mayRename ? (
        <RenameForm headingRef={headingRef} workspace={workspace} />
      ) : (
        <ReadOnlyName workspace={workspace} />
      )}
      {mayDelete ? <DangerZone headingRef={headingRef} workspace={workspace} /> : null}
    </SettingsSection>
  );
};
