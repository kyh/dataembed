"use client";

import {
  CreateWorkspaceButton,
  CreateWorkspaceFields,
  useCreateWorkspaceForm,
} from "./create-workspace-form";

/**
 * The page a person without a workspace lands on (sign-up couldn't make theirs, or they left or
 * deleted every one): name one, and it opens, with People, Companies and Deals to start.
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
          You&apos;re not in a workspace yet. Make one to start: you&apos;ll be its owner, it comes
          with People, Companies and Deals, and you can invite people once it&apos;s open.
        </p>
      </div>
      <CreateWorkspaceFields create={create} />
      <CreateWorkspaceButton create={create} />
    </form>
  );
};
