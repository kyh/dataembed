"use client";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { useAppForm } from "@repo/ui/lib/form";

import { collapseDisplayText } from "@repo/contract/workspace/display-name";

import { useCreateWorkspace } from "./use-workspace-mutations";
import { typedWorkspaceName } from "./workspace-name";

interface CreateWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Name a new workspace; it opens once created, with People, Companies and Deals to start. */
export const CreateWorkspaceDialog = ({ onOpenChange, open }: CreateWorkspaceDialogProps) => {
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

  const close = (next: boolean) => {
    if (busy) {
      return;
    }
    onOpenChange(next);
    if (!next) {
      form.reset();
      create.reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid min-w-0 gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Create a workspace</DialogTitle>
            <DialogDescription>
              You&apos;ll be its owner. It starts with People, Companies and Deals, and you can
              invite people once it&apos;s open.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <form.AppField name="name" validators={{ onChange: typedWorkspaceName }}>
              {(field) => (
                <field.TextField label="Name" required placeholder="Acme" autoComplete="off" />
              )}
            </form.AppField>
            {create.error ? <FieldError>{create.error.message}</FieldError> : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => close(false)}>
              Cancel
            </Button>
            <form.Subscribe selector={(state) => state.canSubmit && !state.isDefaultValue}>
              {(canCreate) => (
                <Button type="submit" disabled={!canCreate} loading={busy}>
                  Create workspace
                </Button>
              )}
            </form.Subscribe>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
