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
import { toast } from "@repo/ui/components/sonner";

import type { Workspace } from "@repo/contract/workspace/workspace-contract";

import { isStandingRefusal } from "./auth-result";
import { useDeleteWorkspace } from "./use-workspace-mutations";
import { normalizeWorkspaceName } from "./workspace-name";

interface DeleteWorkspaceDialogProps {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspace: Workspace;
}

/**
 * Deleting a workspace can't be undone, so it asks for the workspace's name first: as shown, so
 * spacing a page collapses (a name saved with double spaces) needn't be typed. A name that shows
 * as nothing (saved before names were cleaned up, made of invisible characters only) can't be
 * typed back, so its slug is asked for instead. Once deleted, home opens another of the person's
 * workspaces (or a new personal one).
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
  const shownName = normalizeWorkspaceName(workspace.name);
  const confirmWith = shownName === "" ? workspace.slug : shownName;
  const typedNormalized = normalizeWorkspaceName(typed);
  // Never an empty match: there is always something to type.
  const confirmed = typedNormalized.length > 0 && typedNormalized === confirmWith;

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
        {/* `min-w-0` down the grid: a long unbroken name wraps instead of widening the dialog. */}
        <form
          className="grid min-w-0 gap-6 *:min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirmed) {
              remove.mutate(undefined, {
                onError: (error) => {
                  // The page re-reads their role and stops offering this dialog: say why there.
                  if (isStandingRefusal(error)) {
                    toast.error(error.message);
                  }
                },
              });
            }
          }}
        >
          <DialogHeader>
            {/* Clear of the close button in the corner when the name wraps. */}
            <DialogTitle className="pr-6 [overflow-wrap:anywhere]">
              {shownName === "" ? "Delete this workspace?" : `Delete ${shownName}?`}
            </DialogTitle>
            <DialogDescription>
              Everyone loses access, and its views, settings, API keys and the records stored in it
              are deleted. This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              {/* A block, not the label's usual flex row, so the name wraps within the sentence. */}
              <FieldLabel htmlFor={confirmId} className="block [overflow-wrap:anywhere]">
                Type <span className="font-semibold">{confirmWith}</span> to confirm
              </FieldLabel>
              <Input
                id={confirmId}
                value={typed}
                required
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
            <Button type="submit" variant="destructive" disabled={!confirmed} loading={busy}>
              Delete workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
