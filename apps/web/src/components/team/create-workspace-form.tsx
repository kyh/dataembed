"use client";

import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import { collapseDisplayText } from "@repo/contract/workspace/display-name";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { useLeaving } from "@/hooks/use-leaving";
import { orpc } from "@/orpc/client";

import { typedWorkspaceName } from "./workspace-name";

/**
 * Promises no tables and no sample: creating one connects no data source, and a server may have no
 * sample.
 */
export const NEW_WORKSPACE_DESCRIPTION =
  "You'll be its owner. It starts empty: connect your database once it's open, and invite people.";

/** The form that names a new workspace, for a shell (a page, a dialog) to frame. */
export const useCreateWorkspaceForm = () => {
  const router = useRouter();
  // A failure shows under the name; success opens the new workspace.
  const create = useMutation(
    orpc.workspace.create.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ workspace }) => {
        router.push(workspacePath(workspace.slug));
      },
    }),
  );
  const form = useAppForm({
    defaultValues: { name: "" },
    // Saved as the server stores it: whitespace runs collapsed, ends trimmed.
    onSubmit: ({ value }) => {
      create.mutate({ name: collapseDisplayText(value.name) });
    },
  });
  // Until the new workspace has opened.
  const busy = useLeaving(create);
  return {
    busy,
    error: create.error,
    form,
    reset: () => {
      form.reset();
      create.reset();
    },
  };
};

type CreateWorkspaceForm = ReturnType<typeof useCreateWorkspaceForm>;

/** The name, and why the last create failed. */
export const CreateWorkspaceFields = ({ create }: { create: CreateWorkspaceForm }) => (
  <FieldGroup>
    <create.form.AppField name="name" validators={{ onChange: typedWorkspaceName }}>
      {(field) => <field.TextField label="Name" required placeholder="Acme" autoComplete="off" />}
    </create.form.AppField>
    {create.error ? <FieldError>{create.error.message}</FieldError> : null}
  </FieldGroup>
);

export const CreateWorkspaceButton = ({ create }: { create: CreateWorkspaceForm }) => (
  <create.form.Subscribe selector={(state) => state.canSubmit && !state.isDefaultValue}>
    {(canCreate) => (
      <Button type="submit" disabled={!canCreate} loading={create.busy}>
        Create workspace
      </Button>
    )}
  </create.form.Subscribe>
);
