"use client";

import { FormDialog } from "@repo/ui/components/form/form-dialog";

import {
  CreateWorkspaceButton,
  CreateWorkspaceFields,
  NEW_WORKSPACE_DESCRIPTION,
  useCreateWorkspaceForm,
} from "./create-workspace-form.tsx";

interface CreateWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Name a new workspace; it opens once created, empty until a database is connected. */
export const CreateWorkspaceDialog = ({ onOpenChange, open }: CreateWorkspaceDialogProps) => {
  const create = useCreateWorkspaceForm();

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      busy={create.busy}
      onClose={() => {
        create.reset();
      }}
      onSubmit={async () => {
        await create.form.handleSubmit();
      }}
      title="Create a workspace"
      description={NEW_WORKSPACE_DESCRIPTION}
      submit={<CreateWorkspaceButton create={create} />}
    >
      <CreateWorkspaceFields create={create} />
    </FormDialog>
  );
};
