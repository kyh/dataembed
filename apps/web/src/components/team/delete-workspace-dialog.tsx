"use client";

import { useRouter } from "next/navigation";
import { useStore } from "@tanstack/react-form";
import { useMutation } from "@tanstack/react-query";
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

import { confirmsWorkspaceName } from "@repo/contract/workspace/display-name";
import type { Workspace } from "@repo/contract/workspace/workspace-schema";
import { deleteWorkspaceInput } from "@repo/contract/workspace/workspace-schema";
import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useLeaving } from "@/hooks/use-leaving";
import { isRefusal, showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";

import { focusHeadingOnRefusal } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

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
  const slug = useWorkspaceSlug();
  const router = useRouter();
  const remove = useMutation(
    orpc.workspace.delete.mutationOptions({
      // The dialog shows a failure itself, but a refusal of the viewer's standing is a toast: the
      // page re-reads their role and stops offering the dialog.
      meta: { errorToast: false },
      onError: (error) => {
        if (isRefusal(error)) {
          showError(error);
        }
      },
      onSettled: (_answer, error) => focusHeadingOnRefusal(headingRef, error),
      onSuccess: () => {
        router.replace(APP_ENTRY_PATH);
      },
    }),
  );
  // Until another workspace has opened.
  const busy = useLeaving(remove);
  const form = useAppForm({
    defaultValues: { confirmName: "" },
    onSubmit: ({ value }) => {
      remove.mutate({ confirmName: value.confirmName, workspace: slug });
    },
    validators: { onSubmit: deleteWorkspaceInput },
  });
  const confirmed = useStore(form.store, (state) =>
    confirmsWorkspaceName(state.values.confirmName, workspace.name),
  );

  const close = (next: boolean) => {
    if (busy) {
      return;
    }
    onOpenChange(next);
    if (!next) {
      form.reset();
      remove.reset();
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" finalFocus={headingRef}>
        <form
          className="grid min-w-0 gap-6 *:min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="pr-6 [overflow-wrap:anywhere]">
              Delete {workspace.name}?
            </DialogTitle>
            <DialogDescription>
              Everyone loses access. Its members, invitations, objects, views, layouts, plugins, API
              keys, activity and sample database are deleted; connected databases aren&apos;t
              touched. This can&apos;t be undone.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <form.AppField name="confirmName">
              {(field) => (
                <field.TextField
                  label={
                    <>
                      Type <span className="font-semibold">{workspace.name}</span> to confirm
                    </>
                  }
                  labelClassName="block [overflow-wrap:anywhere]"
                  required
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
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
