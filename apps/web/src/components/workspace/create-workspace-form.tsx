"use client";

import { collapseDisplayText } from "@repo/contract/workspace/display-name";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { useLeaving } from "#/hooks/use-leaving.ts";
import { orpc } from "#/orpc/client.ts";

import { typedWorkspaceName } from "./workspace-name.ts";

/**
 * Promises no tables and no sample: creating one connects no data source, and a server may have no
 * sample.
 */
export const NEW_WORKSPACE_DESCRIPTION =
  "You'll be its owner. It starts empty: connect your database once it's open, and invite people.";

/**
 * The form that names a new workspace, for a shell (a page, a dialog) to frame. It opens the
 * workspace, or `next` (a same-origin path a flow asked to return to, as a pairing link does).
 */
export const useCreateWorkspaceForm = (next: string | null = null) => {
  const router = useRouter();

  const create = useMutation(
    orpc.workspaces.create.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ workspace }) => {
        router.push(next ?? workspacePath(workspace.slug));
      },
    }),
  );

  const form = useAppForm({
    defaultValues: { name: "" },
    onSubmit: ({ value }) => {
      create.mutate({ name: collapseDisplayText(value.name) });
    },
  });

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
