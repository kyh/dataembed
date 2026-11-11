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

import {
  CreateWorkspaceButton,
  CreateWorkspaceFields,
  useCreateWorkspaceForm,
} from "./create-workspace-form";

interface CreateWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}

/** Name a new workspace; it opens once created, with People, Companies and Deals to start. */
export const CreateWorkspaceDialog = ({ onOpenChange, open }: CreateWorkspaceDialogProps) => {
  const create = useCreateWorkspaceForm();

  const close = (next: boolean) => {
    if (create.busy) {
      return;
    }
    onOpenChange(next);
    if (!next) {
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
            void create.form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Create a workspace</DialogTitle>
            <DialogDescription>
              You&apos;ll be its owner. It starts with People, Companies and Deals, and you can
              invite people once it&apos;s open.
            </DialogDescription>
          </DialogHeader>
          <CreateWorkspaceFields create={create} />
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={create.busy}
              onClick={() => close(false)}
            >
              Cancel
            </Button>
            <CreateWorkspaceButton create={create} />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
