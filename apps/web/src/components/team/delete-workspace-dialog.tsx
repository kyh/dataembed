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

import { confirmsWorkspaceName } from "@repo/contract/workspace/display-name";
import type { Workspace } from "@repo/contract/workspace/workspace-schema";
import { showError } from "@/lib/show-error";

import { isStandingRefusal } from "./team-refusals";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";
import { useDeleteWorkspace } from "./use-workspace-mutations";

interface DeleteWorkspaceDialogProps {
  /**
   * General's heading: where focus goes once the dialog closes, or once a refusal takes it away
   * with the danger zone (the viewer is no longer an owner).
   */
  headingRef: HeadingRef;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspace: Workspace;
}

/**
 * Deleting a workspace can't be undone, so it asks for the workspace's name first: as shown, so
 * characters nobody sees needn't be typed (`confirmsWorkspaceName`, which the server checks the
 * typed text with too). Once deleted, the app opens another of the person's workspaces, or the
 * page that makes one when this was their last.
 */
export const DeleteWorkspaceDialog = ({
  headingRef,
  onOpenChange,
  open,
  workspace,
}: DeleteWorkspaceDialogProps) => {
  const confirmId = useId();
  const [typed, setTyped] = useState("");
  const remove = useDeleteWorkspace(headingRef);
  // Stays busy after success: another workspace is opening.
  const busy = remove.isPending || remove.isSuccess;
  const confirmed = confirmsWorkspaceName(typed, workspace.name);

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
      <DialogContent className="sm:max-w-md" finalFocus={headingRef}>
        {/* `min-w-0` down the grid: a long unbroken name wraps instead of widening the dialog. */}
        <form
          className="grid min-w-0 gap-6 *:min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirmed) {
              remove.mutate(
                { confirmName: typed },
                {
                  onError: (error) => {
                    // The page re-reads their role and stops offering this dialog: say why there.
                    if (isStandingRefusal(error)) {
                      showError(error);
                    }
                  },
                },
              );
            }
          }}
        >
          <DialogHeader>
            {/* Clear of the close button in the corner when the name wraps. */}
            <DialogTitle className="pr-6 [overflow-wrap:anywhere]">
              Delete {workspace.name}?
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
                Type <span className="font-semibold">{workspace.name}</span> to confirm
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
