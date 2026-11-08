"use client";

import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import { collapseDisplayText } from "@repo/contract/workspace/display-name";

import { useCreateWorkspace } from "./use-workspace-mutations";
import { typedWorkspaceName } from "./workspace-name";

/**
 * The page a person without a workspace lands on (sign-up couldn't make theirs, or they left or
 * deleted every one): name one, and it opens, with People, Companies and Deals to start.
 */
export const NewWorkspace = () => {
  const create = useCreateWorkspace();
  // Stays busy after success: the new workspace is opening.
  const busy = create.isPending || create.isSuccess;
  const form = useAppForm({
    defaultValues: { name: "" },
    // Saved as the server stores it: whitespace runs collapsed, ends trimmed.
    onSubmit: ({ value }) => {
      create.mutate({ name: collapseDisplayText(value.name) });
    },
  });

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex flex-col gap-2 text-center">
        <h1 className="text-xl font-semibold tracking-tight">Create a workspace</h1>
        <p className="text-sm text-balance text-muted-foreground">
          You&apos;re not in a workspace yet. Make one to start: you&apos;ll be its owner, it comes
          with People, Companies and Deals, and you can invite people once it&apos;s open.
        </p>
      </div>
      <FieldGroup>
        <form.AppField name="name" validators={{ onChange: typedWorkspaceName }}>
          {(field) => (
            <field.TextField label="Name" required placeholder="Acme" autoComplete="off" />
          )}
        </form.AppField>
        {create.error ? <FieldError>{create.error.message}</FieldError> : null}
      </FieldGroup>
      <form.Subscribe selector={(state) => state.canSubmit && !state.isDefaultValue}>
        {(canCreate) => (
          <Button type="submit" disabled={!canCreate} loading={busy}>
            Create workspace
          </Button>
        )}
      </form.Subscribe>
    </form>
  );
};
