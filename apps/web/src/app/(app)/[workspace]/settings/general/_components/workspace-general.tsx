"use client";

import { mayCall } from "@repo/contract/procedure-access";
import { collapseDisplayText } from "@repo/contract/workspace/display-name";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { Button } from "@repo/ui/components/button";
import { FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { SettingsPage } from "#/components/settings/settings-page.tsx";
import { typedWorkspaceName } from "#/components/workspace/workspace-name.ts";
import {
  focusHeadingOnRefusal,
  useFocusHeadingWhenControlsGo,
} from "#/hooks/use-focus-heading-when-controls-go.ts";
import type { HeadingRef } from "#/hooks/use-focus-heading-when-controls-go.ts";
import { orpc } from "#/orpc/client.ts";

import { DeleteWorkspaceDialog } from "./delete-workspace-dialog.tsx";
import { WorkspaceDocumentSection } from "./workspace-document-section.tsx";

const RenameForm = ({
  headingRef,
  workspace,
}: {
  headingRef: HeadingRef;
  workspace: WorkspaceSummary["workspace"];
}) => {
  const slug = useWorkspaceSlug();
  const inputRef = useRef<HTMLInputElement>(null);

  const rename = useMutation(
    orpc.workspaces.setName.mutationOptions({
      onSettled: (_answer, error) => {
        focusHeadingOnRefusal(headingRef, error);
      },
    }),
  );

  const form = useAppForm({
    defaultValues: { name: workspace.name },
    onSubmit: ({ value }) => {
      rename.mutate(
        { name: collapseDisplayText(value.name), workspace: slug },
        {
          onSettled: () => {
            if (document.activeElement === null || document.activeElement === document.body) {
              inputRef.current?.focus();
            }
          },
          onSuccess: () => {
            form.reset();
            toast.success("Workspace renamed");
          },
        },
      );
    },
  });

  return (
    <form
      className="flex flex-col gap-4 rounded-card border bg-fill-hover p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="name" validators={{ onChange: typedWorkspaceName }}>
          {(field) => (
            <field.TextField
              ref={inputRef}
              label="Workspace name"
              description="Shown in the sidebar and in invitations."
              required
              autoComplete="off"
              className="[&_input]:max-w-sm"
            />
          )}
        </form.AppField>
      </FieldGroup>
      <div>
        <form.Subscribe
          selector={(state) =>
            state.canSubmit && collapseDisplayText(state.values.name) !== workspace.name
          }
        >
          {(changed) => (
            <Button type="submit" size="sm" disabled={!changed} loading={rename.isPending}>
              Save
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
};

const ReadOnlyName = ({ workspace }: { workspace: WorkspaceSummary["workspace"] }) => (
  <div className="flex flex-col gap-3 rounded-card border bg-fill-hover p-4">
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
  workspace: WorkspaceSummary["workspace"];
}) => {
  const [deleting, setDeleting] = useState(false);

  return (
    <section
      aria-labelledby="delete-workspace"
      className="flex min-h-14 flex-wrap items-center justify-between gap-3 rounded-card border bg-fill-hover px-4 py-2.5"
    >
      <div className="min-w-0">
        <h3 id="delete-workspace" className="text-(length:--ui-text) font-medium">
          Delete workspace
        </h3>
        <p className="mt-0.5 max-w-xl text-xs text-subtle-foreground [overflow-wrap:anywhere]">
          Deletes {workspace.name} for everyone. Connected databases aren&apos;t touched.
        </p>
      </div>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={() => {
          setDeleting(true);
        }}
      >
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

export const WorkspaceGeneral = () => {
  const slug = useWorkspaceSlug();

  const { workspace } = useSuspenseQuery(
    orpc.workspaces.get.queryOptions({ input: { workspace: slug } }),
  ).data;

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mayRename = mayCall(["workspaces", "setName"], workspace.role);
  const mayDelete = mayCall(["workspaces", "delete"], workspace.role);
  useFocusHeadingWhenControlsGo(headingRef, mayRename);

  return (
    <SettingsPage
      headingRef={headingRef}
      title="General"
      description={
        mayDelete
          ? "Rename the workspace, copy its setup, or delete it."
          : "The workspace's name and its setup."
      }
    >
      {mayRename ? (
        <RenameForm headingRef={headingRef} workspace={workspace} />
      ) : (
        <ReadOnlyName workspace={workspace} />
      )}
      <WorkspaceDocumentSection workspace={workspace} />
      {mayDelete ? <DangerZone headingRef={headingRef} workspace={workspace} /> : null}
    </SettingsPage>
  );
};
