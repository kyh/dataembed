"use client";

import { useId, useState } from "react";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@repo/ui/components/field";
import { Input } from "@repo/ui/components/input";

import type { Workspace } from "@repo/contract/workspace/workspace-contract";

import { useDeleteWorkspace } from "./use-workspace-mutations";

interface DeleteWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspace: Workspace;
}

/**
 * Deleting a workspace can't be undone, so it asks for the workspace's exact name first. Once
 * deleted, home opens another of the person's workspaces (or a new personal one).
 */
export const DeleteWorkspaceDialog = ({
  onOpenChange,
  open,
  workspace,
}: DeleteWorkspaceDialogProps) => {
  const confirmId = useId();
  const [typed, setTyped] = useState("");
  const remove = useDeleteWorkspace(workspace.id);
  // Stays busy after success: home is loading.
  const busy = remove.isPending || remove.isSuccess;

  const close = (next: boolean) => {
    if (busy) {
      return;
    }
    onOpenChange(next);
    if (!next) {
      setTyped("");
      remove.reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            if (typed === workspace.name) {
              remove.mutate();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Delete {workspace.name}?</DialogTitle>
            <DialogDescription>
              Everyone loses access, and its views, settings, API keys and the records stored in it
              are deleted. This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={confirmId}>
                Type <span className="font-semibold">{workspace.name}</span> to confirm
              </FieldLabel>
              <Input
                id={confirmId}
                value={typed}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setTyped(event.target.value)}
              />
            </Field>
            {remove.error ? <FieldError>{remove.error.message}</FieldError> : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => close(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={typed !== workspace.name}
              loading={busy}
            >
              Delete workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
