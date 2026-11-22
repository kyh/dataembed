"use client";

import {
  CreateWorkspaceButton,
  CreateWorkspaceFields,
  NEW_WORKSPACE_DESCRIPTION,
  useCreateWorkspaceForm,
} from "@/components/workspace/create-workspace-form";

/**
 * The page a person without a workspace lands on (sign-up couldn't make theirs, or they left or
 * deleted every one): name one, and it opens, empty until a database is connected.
 */
export const NewWorkspace = () => {
  const create = useCreateWorkspaceForm();

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void create.form.handleSubmit();
      }}
    >
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Create a workspace</h1>
        <p className="text-sm text-balance text-muted-foreground">
          You&apos;re not in a workspace yet. Make one to start. {NEW_WORKSPACE_DESCRIPTION}
        </p>
      </div>
      <CreateWorkspaceFields create={create} />
      <CreateWorkspaceButton create={create} />
    </form>
  );
};
